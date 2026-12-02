import { ApiError } from '../errors.js';
import { encodeEnvironmentCursor, environmentReadingFromRow } from '../validation/environmentReadings.js';

const columns = 'id,device_id,source_id,reading_kind,value,occurred_at,received_at';

export function createEnvironmentReadingsRepository(supabase) {
    const ordered = () => supabase.from('environment_readings').select(columns)
        .order('occurred_at', { ascending: false }).order('id', { ascending: false });

    async function latest(kind) {
        const { data, error } = await ordered().eq('reading_kind', kind).limit(1)
            .abortSignal(AbortSignal.timeout(10_000));
        if (error || !Array.isArray(data) || data.length > 1) throw new Error();
        if (!data.length) return null;
        const reading = environmentReadingFromRow(data[0]);
        if (reading.readingKind !== kind) throw new Error();
        return reading;
    }

    return {
        async list(filters) {
            try {
                const { readingKind, limit, cursor } = filters;
                let query = supabase.from('environment_readings').select(columns, { count: 'exact' })
                    .order('occurred_at', { ascending: false }).order('id', { ascending: false })
                    .limit(limit + 1);
                if (readingKind) query = query.eq('reading_kind', readingKind);
                if (cursor) {
                    query = query.or(`occurred_at.lt."${cursor.occurredAt}",and(occurred_at.eq."${cursor.occurredAt}",id.lt.${cursor.id})`);
                }
                // Card queries are independent of the current history page and kind filter.
                const [history, temperature, humidity] = await Promise.all([
                    query.abortSignal(AbortSignal.timeout(10_000)),
                    latest('temperature_celsius'), latest('relative_humidity_percent'),
                ]);
                const { data, error, count } = history;
                if (error || !Array.isArray(data) || !Number.isInteger(count)
                    || count < data.length || (count > 0 && !data.length)) throw new Error();
                // Validate even the lookahead row; malformed storage must never look empty.
                const validated = data.map(environmentReadingFromRow);
                if (readingKind && validated.some(row => row.readingKind !== readingKind)) throw new Error();
                const rows = data.slice(0, limit);
                return {
                    items: validated.slice(0, limit),
                    nextCursor: count > rows.length ? encodeEnvironmentCursor(rows.at(-1), filters) : null,
                    latest: { temperature, humidity },
                };
            } catch {
                throw new ApiError(503, 'PERSISTENCE_UNAVAILABLE', 'No pudimos consultar las lecturas ambientales. Inténtalo de nuevo.');
            }
        },
    };
}
