import { ApiError } from '../errors.js';
import { createRoutesRepository } from './routes.js';
import { calculateOccupancy } from '../services/occupancy.js';
import { z } from 'zod';

const reviewRow = z.object({
    id: z.uuid(), notice_key: z.string().regex(/^[0-9a-f]{64}$/), route_id: z.string().min(1),
    event_id: z.uuid(), kind: z.enum(['overdue_entry', 'unmatched_exit', 'future_event', 'ambiguous_order']),
    action: z.enum(['reviewed', 'reopened']), admin_user_id: z.uuid(),
    acted_at: z.string().refine(value => Number.isFinite(Date.parse(value))),
    previous_review_id: z.uuid().nullable(), note: z.string().min(1).max(500).nullable(),
});
const publicReview = input => {
    const row = reviewRow.parse(input);
    return { id: row.id, noticeKey: row.notice_key, routeId: row.route_id, eventId: row.event_id,
        kind: row.kind, action: row.action, reviewedBy: row.admin_user_id,
        actedAt: new Date(row.acted_at).toISOString(), previousReviewId: row.previous_review_id, note: row.note };
};
const missingMigration = error => ['PGRST205', '42P01', 'PGRST202'].includes(error?.code);
const migrationRequired = () => new ApiError(503, 'OCCUPANCY_REVIEWS_UNAVAILABLE',
    'Falta aplicar la migración 012 para guardar las revisiones en la base de datos.');

export function createOccupancyRepository(supabase, { now = Date.now } = {}) {
    const routesRepository = createRoutesRepository(supabase);
    const repository = {
        async summary({ reviewAfterSeconds = null } = {}) {
            const asOf = new Date(now()).toISOString();
            const signal = AbortSignal.timeout(12_000);
            try {
                const [routes, settings] = await Promise.all([
                    routesRepository.getRoutes(),
                    supabase.from('routes').select('id,occupancy_timeout_seconds', { count: 'exact' })
                        .order('id', { ascending: true }).abortSignal(signal),
                ]);
                if (settings.error || !Array.isArray(settings.data)
                    || settings.count !== settings.data.length || settings.data.length !== routes.length
                    || new Set(settings.data.map(row => row.id)).size !== routes.length) throw new Error();
                const config = new Map(settings.data.map(row => [row.id, row]));
                const configuredRoutes = routes.map(route => {
                    if (!config.has(route.id)) throw new Error();
                    return { ...route, occupancy_timeout_seconds: config.get(route.id).occupancy_timeout_seconds };
                });
                const events = [];
                let total = null;
                do {
                    // Use a fixed receipt cutoff and read every page, including Supabase row caps.
                    // Late events retain their original occurrence time and are reordered in reconstruction.
                    const page = await supabase.from('detections')
                        .select('id,route_id,event_type,occurred_at,received_at', { count: 'exact' })
                        .lte('received_at', asOf)
                        .order('received_at', { ascending: true }).order('id', { ascending: true })
                        .range(events.length, events.length + 499).abortSignal(signal);
                    if (page.error || !Array.isArray(page.data) || !Number.isInteger(page.count)
                        || page.count < 0 || (total !== null && total !== page.count)
                        || events.length + page.data.length > page.count
                        || (events.length < page.count && page.data.length === 0)) throw new Error();
                    total = page.count;
                    events.push(...page.data);
                } while (events.length < total);
                const history = [];
                let reviewsAvailable = true;
                let reviewTotal = null;
                do {
                    const page = await supabase.from('occupancy_review_events')
                        .select('id,notice_key,route_id,event_id,kind,action,admin_user_id,acted_at,previous_review_id,note', { count: 'exact' })
                        .order('revision', { ascending: false }).range(history.length, history.length + 499)
                        .abortSignal(signal);
                    if (missingMigration(page.error)) { reviewsAvailable = false; break; }
                    if (page.error || !Array.isArray(page.data) || !Number.isInteger(page.count)
                        || page.count < 0 || (reviewTotal !== null && reviewTotal !== page.count)
                        || history.length + page.data.length > page.count
                        || (history.length < page.count && !page.data.length)) throw new Error();
                    reviewTotal = page.count;
                    history.push(...page.data.map(publicReview));
                } while (history.length < reviewTotal);
                if (new Set(history.map(row => row.id)).size !== history.length) throw new Error();
                const latest = new Map();
                for (const review of history) {
                    if (!config.has(review.routeId)) throw new Error();
                    if (!latest.has(review.noticeKey)) latest.set(review.noticeKey, review);
                }
                const counts = calculateOccupancy(configuredRoutes, events, { asOf, reviewAfterSeconds }).map(count => {
                    const notices = count.notices.map(notice => {
                        const review = latest.get(notice.key) ?? null;
                        if (review && (review.routeId !== count.routeId || review.eventId !== notice.eventId
                            || review.kind !== notice.kind)) throw new Error();
                        return { ...notice, review };
                    });
                    return { ...count, notices,
                        activeNoticeCount: notices.filter(notice => notice.review?.action !== 'reviewed').length,
                        reviewedNoticeCount: notices.filter(notice => notice.review?.action === 'reviewed').length,
                        unreviewedOverdueCount: notices.filter(notice => notice.kind === 'overdue_entry'
                            && notice.review?.action !== 'reviewed').length,
                        reviewHistory: history.filter(review => review.routeId === count.routeId),
                    };
                });
                return { asOf, routes, counts, reviewsAvailable };
            } catch {
                throw new ApiError(503, 'PERSISTENCE_UNAVAILABLE',
                    'No pudimos calcular la ocupación completa. Inténtalo de nuevo.');
            }
        },
        async review(input, adminUserId) {
            if (!z.uuid().safeParse(adminUserId).success) {
                throw new ApiError(403, 'FORBIDDEN', 'No se pudo verificar al administrador.');
            }
            const snapshot = await repository.summary({ reviewAfterSeconds: input.reviewAfterSeconds });
            if (!snapshot.reviewsAvailable) throw migrationRequired();
            const route = snapshot.counts.find(count => count.routeId === input.routeId);
            if (!route) throw new ApiError(404, 'NOT_FOUND', 'La ruta ya no está disponible.');
            const notice = route.notices.find(notice => notice.key === input.noticeKey);
            if (!notice) throw new ApiError(409, 'OCCUPANCY_NOTICE_CHANGED',
                'El aviso ya no está activo. Actualiza los datos antes de continuar.');
            try {
                const { data, error } = await supabase.rpc('set_occupancy_notice_review', {
                    p_notice_key: notice.key, p_route_id: input.routeId, p_event_id: notice.eventId,
                    p_kind: notice.kind, p_action: input.action, p_admin_user_id: adminUserId,
                    p_expected_review_id: input.expectedReviewId, p_note: input.note,
                }).abortSignal(AbortSignal.timeout(10_000));
                if (missingMigration(error)) throw migrationRequired();
                if (error?.message === 'OCCUPANCY_REVIEW_CONFLICT') {
                    throw new ApiError(409, 'OCCUPANCY_REVIEW_CONFLICT', 'Otro administrador cambió este aviso. Consulta su estado actualizado.');
                }
                if (error?.message === 'OCCUPANCY_REVIEW_FORBIDDEN') throw new ApiError(403, 'FORBIDDEN', 'Tu cuenta ya no tiene acceso administrativo.');
                if (error) throw new Error();
                const review = publicReview(data);
                if (review.noticeKey !== notice.key || review.routeId !== input.routeId
                    || review.eventId !== notice.eventId || review.kind !== notice.kind
                    || review.action !== input.action || review.reviewedBy !== adminUserId
                    || review.previousReviewId !== input.expectedReviewId || review.note !== input.note) throw new Error();
                return review;
            } catch (error) {
                if (error instanceof ApiError) throw error;
                throw new ApiError(503, 'PERSISTENCE_UNAVAILABLE',
                    'No pudimos confirmar la revisión. Consulta el estado actualizado antes de reintentar.');
            }
        },
    };
    return repository;
}
