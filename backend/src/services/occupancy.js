import { z } from 'zod';
import { createHash } from 'node:crypto';

const timestamp = z.iso.datetime({ offset: true })
    .regex(/T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/);
const eventSchema = z.object({
    id: z.uuid(), route_id: z.string().min(1), event_type: z.enum(['entry', 'exit']),
    occurred_at: timestamp, received_at: timestamp,
});

// Preserve PostgreSQL microseconds when two detections occur in one millisecond.
function micros(value) {
    const fraction = value.match(/\.(\d+)(?:Z|[+-]\d{2}:\d{2})$/)?.[1] ?? '';
    return BigInt(Date.parse(value)) * 1000n + BigInt(fraction.padEnd(6, '0').slice(3, 6));
}

// Read-only reconstruction: repeated reads never add to an old balance or edit history.
export function calculateOccupancy(routes, detections, { asOf, reviewAfterSeconds = null }) {
    const now = Date.parse(asOf);
    if (!Number.isFinite(now)) throw new Error('Invalid snapshot time');
    const grouped = new Map(routes.map(route => [route.id, []]));
    const seen = new Set();
    for (const raw of detections) {
        const event = eventSchema.parse(raw);
        const events = grouped.get(event.route_id);
        if (!events || seen.has(event.id)) throw new Error('Inconsistent detection history');
        seen.add(event.id);
        events.push({ ...event, time: micros(event.occurred_at) });
    }
    return routes.map(route => {
        const timeout = reviewAfterSeconds ?? route.occupancy_timeout_seconds;
        if (!Number.isInteger(timeout) || timeout < 1 || timeout > 2147483647) {
            throw new Error('Invalid review duration');
        }
        const events = grouped.get(route.id).sort((a, b) => a.time < b.time ? -1
            : a.time > b.time ? 1 : a.id.localeCompare(b.id));
        const pending = [];
        let matched = 0;
        let entries = 0;
        let exits = 0;
        let unmatchedExits = 0;
        let futureEvents = 0;
        let ambiguousEvents = 0;
        const notices = [];
        function notice(kind, event, extra = '') {
            notices.push({ key: createHash('sha256').update(`${route.id}:${kind}:${event.id}:${extra}`).digest('hex'),
                kind, eventId: event.id, occurredAt: new Date(event.occurred_at).toISOString() });
        }
        for (let index = 0; index < events.length; index++) {
            const event = events[index];
            if (event.event_type === 'entry') entries++;
            else exits++;
            // A timestamp shared by opposing roles cannot establish a reliable order.
            if (index && event.time === events[index - 1].time
                && event.event_type !== events[index - 1].event_type) {
                ambiguousEvents++;
                notice('ambiguous_order', event, events[index - 1].id);
            }
            if (event.time > BigInt(now) * 1000n) { futureEvents++; notice('future_event', event); continue; }
            if (event.event_type === 'entry') pending.push(event);
            else if (matched < pending.length) matched++;
            else { unmatchedExits++; notice('unmatched_exit', event); }
        }
        const remaining = pending.slice(matched);
        const oldest = remaining[0];
        const deadline = event => event.time + BigInt(timeout) * 1000000n;
        const overdue = remaining.filter(event => deadline(event) <= BigInt(now) * 1000n);
        overdue.forEach(event => notice('overdue_entry', event));
        const uncertain = unmatchedExits > 0 || futureEvents > 0 || ambiguousEvents > 0;
        return {
            routeId: route.id, entries, exits, balance: entries - exits,
            occupancy: uncertain ? null : remaining.length,
            pendingCount: remaining.length, overdueCount: overdue.length,
            unmatchedExits, futureEvents, ambiguousEvents,
            reviewAfterSeconds: timeout,
            oldestPendingAt: oldest ? new Date(oldest.occurred_at).toISOString() : null,
            // ISO display rounds microseconds upward so a deadline never looks early.
            nextReviewAt: oldest ? new Date(Number((deadline(oldest) + 999n) / 1000n)).toISOString() : null,
            firstEventAt: events.length ? new Date(events[0].occurred_at).toISOString() : null,
            lastEventAt: events.length ? new Date(events.at(-1).occurred_at).toISOString() : null,
            notices,
            pendingEntries: remaining.map(event => ({
                id: event.id, enteredAt: new Date(event.occurred_at).toISOString(),
                reviewAt: new Date(Number((deadline(event) + 999n) / 1000n)).toISOString(),
                overdue: deadline(event) <= BigInt(now) * 1000n,
            })),
        };
    });
}
