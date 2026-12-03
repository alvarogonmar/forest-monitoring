import { z } from 'zod';
import { ApiError } from '../errors.js';

const schema = z.strictObject({
    reviewAfterSeconds: z.string().regex(/^[1-9]\d{0,4}$/).transform(Number)
        .pipe(z.number().int().max(86400)).optional(),
});

export function validateOccupancy(input) {
    const parsed = schema.safeParse(input);
    if (!parsed.success) throw new ApiError(400, 'VALIDATION_ERROR', 'El tiempo de revisión no es válido.');
    return parsed.data;
}

const reviewSchema = z.strictObject({
    noticeKey: z.string().regex(/^[0-9a-f]{64}$/),
    action: z.enum(['reviewed', 'reopened']),
    expectedReviewId: z.uuid().nullable(),
    note: z.string().trim().min(1).max(500).nullable(),
    reviewAfterSeconds: z.number().int().min(1).max(86400),
});

export function validateOccupancyReview(routeId, body) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(routeId) || routeId.length > 64) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'La ruta no es válida.');
    }
    const parsed = reviewSchema.safeParse(body);
    if (!parsed.success) throw new ApiError(400, 'VALIDATION_ERROR', 'Revisa los datos del aviso.');
    return { routeId, ...parsed.data };
}
