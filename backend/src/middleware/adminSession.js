import { timingSafeEqual } from 'node:crypto';
import { ApiError } from '../errors.js';

export const SESSION_COOKIE_NAME = 'forest_admin_session';

export function readSessionCookie(request) {
    const values = (request.get('cookie') ?? '').split(';').map(part => part.trim())
        .filter(part => part.startsWith(`${SESSION_COOKIE_NAME}=`));
    return values.length === 1 ? values[0].slice(SESSION_COOKIE_NAME.length + 1) : null;
}

export function requireAdmin(authService) {
    return async (request, _response, next) => {
        const token = readSessionCookie(request);
        if (!token || !/^[0-9a-f]{64}$/.test(token)) {
            throw new ApiError(401, 'AUTH_REQUIRED', 'Inicia sesión para continuar.');
        }
        if (!authService) {
            throw new ApiError(503, 'AUTH_UNAVAILABLE', 'El acceso administrativo no está configurado.');
        }
        request.adminSession = await authService.current(token);
        next();
    };
}

// Must run after requireAdmin has restored and verified the current session.
export function requireAdminWrite(allowedOrigins) {
    return (request, _response, next) => {
        const origin = request.get('origin');
        const site = request.get('sec-fetch-site');
        if ((origin && !allowedOrigins.includes(origin))
            || (!origin && site && !['same-origin', 'none'].includes(site))) {
            throw new ApiError(403, 'FORBIDDEN', 'El origen de la petición no está permitido.');
        }
        const supplied = request.get('X-CSRF-Token');
        const expected = request.adminSession?.csrfToken;
        const valid = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
        if (!valid(supplied) || !valid(expected)
            || !timingSafeEqual(Buffer.from(supplied, 'hex'), Buffer.from(expected, 'hex'))) {
            throw new ApiError(403, 'CSRF_INVALID', 'La verificación de la sesión no es válida.');
        }
        next();
    };
}
