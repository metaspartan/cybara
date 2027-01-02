import { agentManager } from "../../core/agent";
import { getAppVersion } from "../../core/build-info";
import { config } from "../../core/config";
import { tables } from "../../core/database";
import { getPostQuantumStatus } from "../../core/pqc";
import { type ProviderType, providerManager, providers } from "../../core/providers";
import { getSystemMonitorSnapshot } from "../../core/system-monitor";
import { createLivenessPayload } from "../health-probe";
import {
  isGatewayReady,
  resolveGatewayHealthStatus,
  resolveProviderConfigurationStatus,
} from "../health-status";
import type { RouteHandler } from "./_shared";
import { makeRawHttpResponse } from "./raw-http-response";
import {
  CYBARA_GATEWAY_API_MIN_CLIENT_VERSION,
  CYBARA_GATEWAY_API_VERSION,
  CYBARA_GATEWAY_IDENTITY_VERSION,
} from "../../../shared/gateway-compatibility";

interface ProcessMemoryUsage {
  heapUsed: number;
  heapTotal: number;
  external: number;
  rss: number;
}

function gatewayInstanceId(): string {
  const stored = config.get<unknown>("gateway_instance_id");
  if (typeof stored === "string" && stored.trim()) return stored.trim();
  const created = crypto.randomUUID();
  config.set("gateway_instance_id", created);
  return created;
}

export function getProcessMemoryUsage(): ProcessMemoryUsage {
  const usage = process.memoryUsage();
  return {
    heapUsed: Math.round(usage.heapUsed / 1024 / 1024),
    heapTotal: Math.round(usage.heapTotal / 1024 / 1024),
    external: Math.round(usage.external / 1024 / 1024),
    rss: Math.round(usage.rss / 1024 / 1024),
  };
}

function checkDatabaseHealth(): { status: "healthy" | "unhealthy"; error?: string } {
  try {
    agentManager.list();
    return { status: "healthy" };
  } catch (error) {
    return {
      status: "unhealthy",
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

interface PostQuantumApiResponse {
  enabled: boolean;
  suite: string;
  compliance: string;
  kem: {
    algorithm: string;
    standard: string;
    security_level: string;
  };
  signature: {
    algorithm: string;
    standard: string;
    security_level: string;
  };
  symmetric: {
    cipher: string;
    kdf: string;
    key_backup_kdf: string;
    security_level: string;
  };
  release_signing: {
    algorithm: string;
    standard: string;
    digest: string;
    security_level: string;
  };
  backup_integrity: {
    algorithm: string;
    digest: string;
  };
}

function postQuantumResponse(): PostQuantumApiResponse {
  const status = getPostQuantumStatus();
  return {
    enabled: status.enabled,
    suite: status.suite,
    compliance: status.compliance,
    kem: {
      algorithm: status.kem.algorithm,
      standard: status.kem.standard,
      security_level: status.kem.securityLevel,
    },
    signature: {
      algorithm: status.signature.algorithm,
      standard: status.signature.standard,
      security_level: status.signature.securityLevel,
    },
    symmetric: {
      cipher: status.symmetric.cipher,
      kdf: status.symmetric.kdf,
      key_backup_kdf: status.symmetric.keyBackupKdf,
      security_level: status.symmetric.securityLevel,
    },
    release_signing: {
      algorithm: status.releaseSigning.algorithm,
      standard: status.releaseSigning.standard,
      digest: status.releaseSigning.digest,
      security_level: status.releaseSigning.securityLevel,
    },
    backup_integrity: {
      algorithm: status.backupIntegrity.algorithm,
      digest: status.backupIntegrity.digest,
    },
  };
}

function healthResponse(): unknown {
  const now = new Date();
  const system = getSystemMonitorSnapshot();
  const database = checkDatabaseHealth();
  const response = {
    product: "cybara",
    status: resolveGatewayHealthStatus(database.status, system.status),
    timestamp: now.toISOString(),
    uptime: process.uptime(),
    version: getAppVersion(),
    instance_id: gatewayInstanceId(),
    compatibility: {
      api_version: CYBARA_GATEWAY_API_VERSION,
      min_client_api_version: CYBARA_GATEWAY_API_MIN_CLIENT_VERSION,
      identity_version: CYBARA_GATEWAY_IDENTITY_VERSION,
    },
    post_quantum: postQuantumResponse(),
    system,
    checks: {
      database,
      agents: agentManager.getStats(),
      providers: providerManager.getStats(),
      memory: getProcessMemoryUsage(),
      system: {
        status: system.status,
        cpuUsagePct: system.cpu.usagePct,
        memoryUsedPct: system.memory.usedPct,
        ...(typeof system.disk?.usedPct === "number" ? { diskUsedPct: system.disk.usedPct } : {}),
      },
    },
  };
  if (response.status === "unhealthy") {
    return makeRawHttpResponse(JSON.stringify(response), "application/json; charset=utf-8", 503);
  }
  return response;
}

function readinessResponse(): unknown {
  const database = checkDatabaseHealth();
  const response = {
    ready: isGatewayReady(database.status),
    timestamp: new Date().toISOString(),
    checks: { database },
  };
  if (!response.ready) {
    return makeRawHttpResponse(JSON.stringify(response), "application/json; charset=utf-8", 503);
  }
  return response;
}

function providerConfigurationResponse(): unknown {
  const providerRows = tables.providers.all() as Array<{
    id: string;
    provider: string;
    name: string;
    api_key?: string | null;
    access_token?: string | null;
    refresh_token?: string | null;
    is_default?: number | boolean;
  }>;
  const providerStates = providerRows.map((provider) => {
    const providerInfo = providers[provider.provider as ProviderType];
    const requiresCredentials = providerInfo?.authType !== "none";
    const hasCredentials = Boolean(
      provider.api_key || provider.access_token || provider.refresh_token
    );
    return {
      id: provider.id,
      provider: provider.provider,
      name: provider.name,
      configured: requiresCredentials ? hasCredentials : true,
      requiresCredentials,
      default: Boolean(provider.is_default),
    };
  });
  const configured = providerStates.filter((provider) => provider.configured).length;
  return {
    kind: "configuration",
    status: resolveProviderConfigurationStatus(providerStates.length, configured),
    summary: {
      total: providerStates.length,
      configured,
      unconfigured: providerStates.length - configured,
    },
    providers: providerStates,
  };
}

export const healthRoutes: Record<string, RouteHandler> = {
  "GET /api/health": healthResponse,
  "GET /api/health/ready": readinessResponse,
  "GET /api/health/live": () => createLivenessPayload(),
  "GET /api/providers/health": providerConfigurationResponse,
  "GET /api/security/pqc": () => postQuantumResponse(),
};
