import fs from 'node:fs';
import path from 'node:path';
import {
  ConfiguredLogLevel,
  getAppEnvironment,
  getMonitoringEnvConfig,
} from '../config/env.js';
import {
  redactSensitiveForLog,
  redactSensitiveString,
} from '../middleware/requestSecurity.js';
import { getAuditCorrelationId } from '../utils/auditContext.js';

export type LogSeverity = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';

export interface StructuredLogEntry {
  timestamp: string;
  level: LogSeverity;
  service: string;
  environment: string;
  correlationId?: string;
  message: string;
  context?: Record<string, unknown>;
}

const SEVERITY_RANK: Record<LogSeverity, number> = {
  DEBUG: 10,
  INFO: 20,
  WARN: 30,
  ERROR: 40,
};

const CONFIGURED_TO_RANK: Record<ConfiguredLogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export function shouldLogSeverity(
  severity: LogSeverity,
  configuredLevel: ConfiguredLogLevel
): boolean {
  return SEVERITY_RANK[severity] >= CONFIGURED_TO_RANK[configuredLevel];
}

export function buildStructuredLogEntry(
  severity: LogSeverity,
  message: string,
  meta?: Record<string, unknown>
): StructuredLogEntry {
  const correlationFromMeta =
    meta && typeof meta.correlationId === 'string' ? meta.correlationId.trim() : '';
  const correlationId = correlationFromMeta || getAuditCorrelationId() || undefined;

  let safeContext: Record<string, unknown> | undefined;
  if (meta && Object.keys(meta).length > 0) {
    const { correlationId: _ignored, ...rest } = meta;
    if (Object.keys(rest).length > 0) {
      safeContext = redactSensitiveForLog(rest) as Record<string, unknown>;
    }
  }

  return {
    timestamp: new Date().toISOString(),
    level: severity,
    service: 'localhub-api',
    environment: getAppEnvironment(),
    ...(correlationId ? { correlationId } : {}),
    message: redactSensitiveString(String(message || '')),
    ...(safeContext ? { context: safeContext } : {}),
  };
}

/**
 * Bounded log rotation helper: keeps at most `maxFiles` archived logs under `logDir`
 * so production disk usage cannot grow without limit when file logging is enabled.
 */
export function appendAndRotateLogLine(
  line: string,
  options: { logDir: string; maxSizeMb: number; maxFiles: number; filename?: string }
): void {
  const logDir = path.resolve(options.logDir);
  const filename = options.filename || 'localhub.log';
  const activePath = path.join(logDir, filename);
  const maxBytes = Math.max(1, options.maxSizeMb) * 1024 * 1024;
  const maxFiles = Math.max(1, options.maxFiles);

  fs.mkdirSync(logDir, { recursive: true });

  if (fs.existsSync(activePath)) {
    const stat = fs.statSync(activePath);
    if (stat.size >= maxBytes) {
      // Shift archived slices up to maxFiles and drop older files
      const oldestArchive = path.join(logDir, `${filename}.${maxFiles}`);
      if (fs.existsSync(oldestArchive)) {
        fs.rmSync(oldestArchive, { force: true });
      }
      for (let idx = maxFiles - 1; idx >= 1; idx--) {
        const src = path.join(logDir, `${filename}.${idx}`);
        const dst = path.join(logDir, `${filename}.${idx + 1}`);
        if (fs.existsSync(src)) {
          fs.renameSync(src, dst);
        }
      }
      fs.renameSync(activePath, path.join(logDir, `${filename}.1`));
    }
  }

  fs.appendFileSync(activePath, `${line}\n`, 'utf8');
}

function formatPrettyLine(entry: StructuredLogEntry): string {
  const corrPart = entry.correlationId ? ` [corr:${entry.correlationId.slice(0, 12)}]` : '';
  const ctxPart = entry.context ? ` ${JSON.stringify(entry.context)}` : '';
  return `${entry.timestamp} [${entry.level}]${corrPart} ${entry.message}${ctxPart}`;
}

function writeLogRecord(
  severity: LogSeverity,
  message: string,
  meta?: Record<string, unknown>
): void {
  const cfg = getMonitoringEnvConfig();
  if (!shouldLogSeverity(severity, cfg.logLevel)) {
    return;
  }

  const entry = buildStructuredLogEntry(severity, message, meta);
  const jsonLine = JSON.stringify(entry);
  const terminalOutput = cfg.logFormat === 'json' ? jsonLine : formatPrettyLine(entry);

  if (severity === 'ERROR') {
    console.error(terminalOutput);
  } else if (severity === 'WARN') {
    console.warn(terminalOutput);
  } else {
    console.log(terminalOutput);
  }

  if (cfg.logToFile) {
    try {
      appendAndRotateLogLine(jsonLine, {
        logDir: cfg.logDir,
        maxSizeMb: cfg.logMaxSizeMb,
        maxFiles: cfg.logMaxFiles,
      });
    } catch (fileErr: unknown) {
      const safeErr = redactSensitiveString(
        fileErr instanceof Error ? fileErr.message : 'File log append failed'
      );
      console.error(JSON.stringify({ timestamp: new Date().toISOString(), level: 'ERROR', message: `[Logger] ${safeErr}` }));
    }
  }
}

export const logger = {
  debug(message: string, meta?: Record<string, unknown>) {
    writeLogRecord('DEBUG', message, meta);
  },
  info(message: string, meta?: Record<string, unknown>) {
    writeLogRecord('INFO', message, meta);
  },
  warn(message: string, meta?: Record<string, unknown>) {
    writeLogRecord('WARN', message, meta);
  },
  error(message: string, meta?: Record<string, unknown>) {
    writeLogRecord('ERROR', message, meta);
  },
};
