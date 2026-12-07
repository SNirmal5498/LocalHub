import { AuditLog, User } from '../db/db.js';
import { AUDIT_TARGET_TYPES, AuditTargetType } from '../models/AuditLog.js';
import {
  getAuditCorrelationId,
  sanitizeAuditPayload,
} from '../utils/auditContext.js';
import { resolveSuperAdminDateWindow } from './superAdminAnalytics.service.js';

export class AuditLogServiceError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, message: string, code = 'AUDIT_LOG_ERROR') {
    super(message);
    this.name = 'AuditLogServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

const VALID_ID_RE = /^[a-zA-Z0-9._:-]{1,120}$/;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parsePositiveInt(raw: unknown, fallback: number, max: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 1) return fallback;
  return Math.min(Math.floor(num), max);
}

function sanitizeCsvCell(raw: unknown): string {
  const str = raw === null || raw === undefined ? '' : String(raw);
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

export async function createSafeAuditLog(params: {
  actor: string;
  actorRole: string;
  actorEmail?: string;
  action: string;
  targetType: AuditTargetType;
  targetId?: string;
  reason?: string;
  previousValue?: any;
  newValue?: any;
  details?: Record<string, any>;
  correlationId?: string;
  idempotencyKey?: string;
  strict?: boolean;
}) {
  const cleanIdempotencyKey =
    typeof params.idempotencyKey === 'string' && params.idempotencyKey.trim()
      ? params.idempotencyKey.trim().slice(0, 140)
      : undefined;

  if (cleanIdempotencyKey) {
    const existing = await AuditLog.findOne({ idempotencyKey: cleanIdempotencyKey }).lean();
    if (existing) {
      return existing;
    }
  }

  try {
    const created = await AuditLog.create({
      actor: String(params.actor || 'system'),
      actorRole: String(params.actorRole || 'unknown'),
      actorEmail: String(params.actorEmail || ''),
      action: String(params.action || 'unknown.action'),
      targetType: params.targetType,
      targetId: String(params.targetId || ''),
      reason: params.reason ? String(params.reason).slice(0, 600) : '',
      ...(params.previousValue !== undefined
        ? { previousValue: sanitizeAuditPayload(params.previousValue) }
        : {}),
      ...(params.newValue !== undefined
        ? { newValue: sanitizeAuditPayload(params.newValue) }
        : {}),
      details: sanitizeAuditPayload(params.details || {}),
      correlationId: params.correlationId || getAuditCorrelationId() || '',
      ...(cleanIdempotencyKey ? { idempotencyKey: cleanIdempotencyKey } : {}),
    });
    return created.toObject();
  } catch (err: any) {
    if (err?.code === 11000 && cleanIdempotencyKey) {
      const existing = await AuditLog.findOne({ idempotencyKey: cleanIdempotencyKey }).lean();
      if (existing) return existing;
    }
    if (params.strict) {
      throw err;
    }
    console.error('[AuditLog] Non-blocking audit write error:', err?.message || err);
    return null;
  }
}

export interface AuditLogQueryFilters {
  q?: unknown;
  action?: unknown;
  targetType?: unknown;
  actorId?: unknown;
  correlationId?: unknown;
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  timezone?: unknown;
  sort?: unknown;
  page?: unknown;
  limit?: unknown;
}

function buildAuditLogMongoQuery(filters: AuditLogQueryFilters) {
  const query: Record<string, any> = {};

  if (
    typeof filters.targetType === 'string' &&
    filters.targetType !== 'all' &&
    filters.targetType.trim()
  ) {
    const t = filters.targetType.trim();
    if (!(AUDIT_TARGET_TYPES as readonly string[]).includes(t)) {
      throw new AuditLogServiceError(400, `Invalid targetType "${t}".`, 'INVALID_TARGET_TYPE');
    }
    query.targetType = t;
  }

  if (typeof filters.action === 'string' && filters.action !== 'all' && filters.action.trim()) {
    const act = filters.action.trim();
    if (act.endsWith('.*')) {
      query.action = new RegExp(`^${escapeRegex(act.slice(0, -1))}`, 'i');
    } else {
      query.action = act;
    }
  }

  if (typeof filters.actorId === 'string' && filters.actorId !== 'all' && filters.actorId.trim()) {
    query.actor = filters.actorId.trim();
  }

  if (typeof filters.correlationId === 'string' && filters.correlationId.trim()) {
    query.correlationId = filters.correlationId.trim();
  }

  const window = resolveSuperAdminDateWindow({
    range: filters.range || 'all',
    startDate: filters.startDate,
    endDate: filters.endDate,
    timezone: filters.timezone,
  });
  if (!window.isAllTime && window.startDate && window.endDate) {
    query.createdAt = { $gte: window.startDate, $lt: window.endDate };
  }

  const q = typeof filters.q === 'string' ? filters.q.trim().slice(0, 120) : '';
  if (q) {
    const rx = new RegExp(escapeRegex(q), 'i');
    query.$or = [
      { _id: rx },
      { eventId: rx },
      { actor: rx },
      { actorEmail: rx },
      { action: rx },
      { targetId: rx },
      { reason: rx },
      { correlationId: rx },
    ];
  }

  return { query, window };
}

function serializeAuditRecordForAdmin(log: any, actorNameMap?: Map<string, string>) {
  return {
    _id: String(log._id),
    eventId: log.eventId || `aud_${log._id}`,
    actor: String(log.actor || ''),
    actorName: actorNameMap?.get(String(log.actor || '')) || (log.actor === 'system' ? 'System' : ''),
    actorRole: String(log.actorRole || ''),
    actorEmail: String(log.actorEmail || ''),
    action: String(log.action || ''),
    targetType: log.targetType,
    targetId: String(log.targetId || ''),
    reason: String(log.reason || log.details?.reason || ''),
    previousValue: sanitizeAuditPayload(log.previousValue ?? log.details?.previousConfig ?? log.details?.previousStatus),
    newValue: sanitizeAuditPayload(log.newValue ?? log.details?.newConfig ?? log.details?.newStatus),
    details: sanitizeAuditPayload(log.details || {}),
    correlationId: String(log.correlationId || ''),
    createdAt: log.createdAt,
  };
}

export async function listSuperAdminAuditLogs(filters: AuditLogQueryFilters = {}) {
  const page = parsePositiveInt(filters.page, 1, 1000);
  const limit = parsePositiveInt(filters.limit, 25, 100);
  const skip = (page - 1) * limit;

  const { query, window } = buildAuditLogMongoQuery(filters);
  const sortOrder: 1 | -1 = filters.sort === 'oldest' ? 1 : -1;

  const [logs, total, distinctActions, admins] = await Promise.all([
    AuditLog.find(query).sort({ createdAt: sortOrder, _id: sortOrder }).skip(skip).limit(limit).lean(),
    AuditLog.countDocuments(query),
    AuditLog.distinct('action'),
    User.find({ role: { $in: ['superadmin', 'admin'] } })
      .select('_id name email role')
      .sort({ name: 1 })
      .lean(),
  ]);

  const actorIds = Array.from(
    new Set(logs.map((l: any) => String(l.actor || '')).filter((id) => id && id !== 'system'))
  );
  const actorDocs =
    actorIds.length > 0
      ? await User.find({ _id: { $in: actorIds } }).select('_id name').lean()
      : [];
  const actorNameMap = new Map(actorDocs.map((u: any) => [String(u._id), String(u.name)]));

  const totalPages = Math.max(1, Math.ceil(total / limit));
  return {
    items: logs.map((l: any) => serializeAuditRecordForAdmin(l, actorNameMap)),
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
    },
    dateWindow: {
      range: window.range,
      timezone: window.timezone,
      startYmd: window.startYmd,
      endInclusiveYmd: window.endInclusiveYmd,
    },
    filterOptions: {
      targetTypes: [...AUDIT_TARGET_TYPES],
      actions: (distinctActions as string[]).filter(Boolean).sort(),
      admins: admins.map((a: any) => ({
        _id: String(a._id),
        name: a.name,
        email: a.email,
        role: a.role,
      })),
    },
  };
}

export async function getSuperAdminAuditLogDetail(rawId: string) {
  const cleanId = typeof rawId === 'string' ? rawId.trim() : '';
  if (!cleanId || !VALID_ID_RE.test(cleanId)) {
    throw new AuditLogServiceError(400, 'Invalid audit log ID.', 'INVALID_AUDIT_LOG_ID');
  }

  const log = await AuditLog.findOne({
    $or: [{ _id: cleanId }, { eventId: cleanId }],
  }).lean();
  if (!log) {
    throw new AuditLogServiceError(404, 'Audit log event not found.', 'AUDIT_LOG_NOT_FOUND');
  }

  const actorDoc =
    log.actor && log.actor !== 'system'
      ? await User.findById(log.actor).select('_id name email role status').lean()
      : null;

  const actorMap = new Map<string, string>(
    actorDoc ? [[String(actorDoc._id), String(actorDoc.name)]] : []
  );

  return {
    event: serializeAuditRecordForAdmin(log, actorMap),
    actorDetails: actorDoc || null,
  };
}

export async function exportAuditLogsCsv(filters: AuditLogQueryFilters = {}) {
  const { query, window } = buildAuditLogMongoQuery(filters);
  const sortOrder: 1 | -1 = filters.sort === 'oldest' ? 1 : -1;

  const rows: string[] = [];
  rows.push(
    [
      '# Report Title',
      'LocalHub SuperAdmin Audit Logs Export',
      'Generated At',
      new Date().toISOString(),
      'Range',
      window.isAllTime ? 'All Time' : `${window.startYmd} to ${window.endInclusiveYmd} (${window.timezone})`,
    ]
      .map(sanitizeCsvCell)
      .join(',')
  );

  rows.push(
    [
      'Event ID',
      'Timestamp (ISO)',
      'Actor ID',
      'Actor Role',
      'Actor Email',
      'Action',
      'Entity Type',
      'Entity ID',
      'Reason / Note',
      'Correlation ID',
    ]
      .map(sanitizeCsvCell)
      .join(',')
  );

  const cursor = AuditLog.find(query)
    .sort({ createdAt: sortOrder, _id: sortOrder })
    .limit(5000)
    .lean()
    .cursor();

  for await (const log of cursor) {
    rows.push(
      [
        log.eventId || `aud_${log._id}`,
        log.createdAt ? new Date(log.createdAt).toISOString() : '',
        log.actor || '',
        log.actorRole || '',
        log.actorEmail || '',
        log.action || '',
        log.targetType || '',
        log.targetId || '',
        log.reason || log.details?.reason || '',
        log.correlationId || '',
      ]
        .map(sanitizeCsvCell)
        .join(',')
    );
  }

  return rows.join('\n');
}
