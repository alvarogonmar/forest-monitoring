import { z } from 'zod';
import { ApiError } from '../errors.js';

const status = z.enum(['pending', 'in_progress', 'completed']);
const schema = z.strictObject({
    id: z.uuid().transform(value => value.toLowerCase()),
    body: z.strictObject({ status, expectedStatus: status }),
});

export function validateHelpRequestStatus(id, body) {
    const parsed = schema.safeParse({ id, body });
    if (!parsed.success) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Revisa el identificador y el estado de la solicitud.');
    }
    return { id: parsed.data.id, ...parsed.data.body };
}
