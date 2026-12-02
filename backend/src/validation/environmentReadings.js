import { z } from 'zod';
import { ApiError } from '../errors.js';

export const readingKinds = ['temperature_celsius', 'relative_humidity_percent'];
const kind = z.enum(readingKinds);
const timestamp = z.iso.datetime({ offset: true })
    .regex(/T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/);
const querySchema = z.strictObject({
    readingKind: kind.optional(),
    limit: z.string().regex(/^[1-9]\d{0,2}$/).transform(Number)
        .pipe(z.number().max(100)).optional(),
    cursor: z.string().min(1).max(2048).regex(/^[A-Za-z0-9_-]+$/).optional(),
});
const cursorSchema = z.strictObject({
    v: z.literal(1),
    occurredAt: timestamp,
    id: z.uuid().transform(value => value.toLowerCase()),
    readingKind: kind.nullable(),
    limit: z.number().int().min(1).max(100),
});

export function validateEnvironmentReadings(input) {
    const parsed = querySchema.safeParse(input);
    const invalid = () => new ApiError(400, 'VALIDATION_ERROR', 'Revisa los filtros del historial ambiental.');
    if (!parsed.success) throw invalid();
    const { readingKind = null, limit = 20, cursor } = parsed.data;
    let boundary = null;
    if (cursor) {
        try {
            const bytes = Buffer.from(cursor, 'base64url');
            if (bytes.toString('base64url') !== cursor) throw new Error();
            boundary = cursorSchema.parse(JSON.parse(bytes.toString('utf8')));
            if (boundary.readingKind !== readingKind || boundary.limit !== limit) throw new Error();
        } catch {
            throw invalid();
        }
    }
    return { readingKind, limit, cursor: boundary };
}

export function encodeEnvironmentCursor(row, { readingKind, limit }) {
    // Preserve PostgreSQL microseconds for pagination; display dates may be rounded.
    const value = cursorSchema.parse({
        v: 1, occurredAt: row.occurred_at, id: row.id, readingKind, limit,
    });
    return Buffer.from(JSON.stringify(value)).toString('base64url');
}

const rowSchema = z.object({
    id: z.uuid(), device_id: z.uuid(), source_id: z.string()
        .refine(value => value.trim().length >= 1 && value.trim().length <= 60),
    reading_kind: kind, value: z.number(), occurred_at: timestamp, received_at: timestamp,
}).refine(row => row.reading_kind === 'temperature_celsius'
    ? row.value >= -60 && row.value <= 100 : row.value >= 0 && row.value <= 100);

export function environmentReadingFromRow(input) {
    const row = rowSchema.parse(input);
    return {
        id: row.id, deviceId: row.device_id, sourceId: row.source_id,
        readingKind: row.reading_kind, value: row.value,
        occurredAt: new Date(row.occurred_at).toISOString(),
        receivedAt: new Date(row.received_at).toISOString(),
    };
}
