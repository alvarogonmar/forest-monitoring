import { Router } from 'express';
import { ApiError } from '../errors.js';
import { requireAdmin, requireAdminWrite } from '../middleware/adminSession.js';
import { validateAdminHelpRequests } from '../validation/adminHelpRequests.js';
import { validateHelpRequestStatus } from '../validation/helpRequestStatus.js';
import { validateEnvironmentReadings } from '../validation/environmentReadings.js';

export function createAdminRouter({ authService, helpRequestsRepository, environmentReadingsRepository, allowedOrigins = [] }) {
    const router = Router();
    router.use(requireAdmin(authService));
    router.get('/environment-readings', async (request, response) => {
        const filters = validateEnvironmentReadings(request.query);
        if (!environmentReadingsRepository) {
            throw new ApiError(503, 'PERSISTENCE_UNAVAILABLE', 'La consulta ambiental no está disponible.');
        }
        response.json(await environmentReadingsRepository.list(filters));
    });
    router.get('/help-requests', async (request, response) => {
        const filters = validateAdminHelpRequests(request.query);
        if (!helpRequestsRepository) {
            throw new ApiError(503, 'PERSISTENCE_UNAVAILABLE', 'El listado no está disponible.');
        }
        response.json(await helpRequestsRepository.list(filters));
    });
    router.patch('/help-requests/:id/status', requireAdminWrite(allowedOrigins), async (request, response) => {
        if (!request.is('application/json')) {
            throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Envía el cambio en formato JSON.');
        }
        const input = validateHelpRequestStatus(request.params.id, request.body);
        if (!helpRequestsRepository) {
            throw new ApiError(503, 'PERSISTENCE_UNAVAILABLE', 'No pudimos guardar el estado.');
        }
        response.json(await helpRequestsRepository.updateStatus(input));
    });
    return router;
}
