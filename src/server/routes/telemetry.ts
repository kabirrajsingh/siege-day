import { Hono } from 'hono';
import { context } from '@devvit/web/server';
import {
  JourneyReceiptStatus as ProtoJourneyReceiptStatus,
  type JourneyReceipt as ProtoJourneyReceipt,
} from '@devvit/protos/json/devvit/plugin/telemetry/telemetry.js';
import {
  TelemetryPluginDefinition,
  type TelemetryPlugin,
} from '@devvit/protos/types/devvit/plugin/telemetry/telemetry.js';
import { getDevvitConfig } from '@devvit/shared-types/server/get-devvit-config.js';
import {
  TELEMETRY_UNSPECIFIED_RECEIPT,
  type JourneyReceipt,
  type JourneyReceiptStatus,
} from '@devvit/analytics/shared/reddit';

export const telemetryRoutes = new Hono();

function toReceiptStatus(status: ProtoJourneyReceiptStatus | undefined): JourneyReceiptStatus {
  switch (status) {
    case ProtoJourneyReceiptStatus.JOURNEY_RECEIPT_VALID:
      return 'JOURNEY_RECEIPT_VALID';
    case ProtoJourneyReceiptStatus.JOURNEY_RECEIPT_DENIED_NOT_ALLOWLISTED:
      return 'JOURNEY_RECEIPT_DENIED_NOT_ALLOWLISTED';
    case ProtoJourneyReceiptStatus.JOURNEY_RECEIPT_DENIED_RATE_LIMITED:
      return 'JOURNEY_RECEIPT_DENIED_RATE_LIMITED';
    case ProtoJourneyReceiptStatus.JOURNEY_RECEIPT_DENIED_DUPLICATE:
      return 'JOURNEY_RECEIPT_DENIED_DUPLICATE';
    case ProtoJourneyReceiptStatus.JOURNEY_RECEIPT_INVALID:
      return 'JOURNEY_RECEIPT_INVALID';
    case ProtoJourneyReceiptStatus.JOURNEY_RECEIPT_DENIED_DISABLED:
      return 'JOURNEY_RECEIPT_DENIED_DISABLED';
    case ProtoJourneyReceiptStatus.JOURNEY_RECEIPT_DENIED_PLAYTEST:
      return 'JOURNEY_RECEIPT_DENIED_PLAYTEST';
    default:
      return 'JOURNEY_RECEIPT_UNSPECIFIED';
  }
}

function toReceipt(receipt: ProtoJourneyReceipt | undefined): JourneyReceipt {
  if (!receipt) return TELEMETRY_UNSPECIFIED_RECEIPT;
  return {
    status: toReceiptStatus(receipt.status),
    message: receipt.message || TELEMETRY_UNSPECIFIED_RECEIPT.message,
  };
}

function getPlugin(): TelemetryPlugin {
  return getDevvitConfig().use<TelemetryPlugin>(TelemetryPluginDefinition);
}

telemetryRoutes.post('/journey/start', async (c) => {
  try {
    const res = await getPlugin().StartJourney({}, context.metadata);
    return c.json({
      journeyId: res.journeyId ?? '',
      receipt: toReceipt(res.receipt),
    });
  } catch {
    return c.json({
      journeyId: '',
      receipt: TELEMETRY_UNSPECIFIED_RECEIPT,
    });
  }
});

telemetryRoutes.post('/journey/progress', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    journeyId?: unknown;
    progress?: unknown;
    action?: unknown;
    actionDetails?: unknown;
  };
  if (typeof body.journeyId !== 'string' || !body.journeyId.trim()) {
    return c.json(
      { error: 'journeyId is required.', receipt: { status: 'JOURNEY_RECEIPT_INVALID', message: 'Invalid journeyId' } },
      400
    );
  }
  if (typeof body.progress !== 'number' || !Number.isFinite(body.progress) || body.progress < 0 || body.progress > 1) {
    return c.json(
      { error: 'progress must be between 0 and 1.', receipt: { status: 'JOURNEY_RECEIPT_INVALID', message: 'Invalid progress' } },
      400
    );
  }
  try {
    const res = await getPlugin().JourneyProgress(
      {
        journeyId: body.journeyId,
        progress: body.progress,
        ...(typeof body.action === 'string' && body.action.trim() ? { action: body.action.trim() } : {}),
        ...(typeof body.actionDetails === 'string' && body.actionDetails.trim()
          ? { actionDetails: body.actionDetails.trim() }
          : {}),
      },
      context.metadata
    );
    return c.json({
      receipt: toReceipt(res.receipt),
      shouldNotifyClient: res.shouldNotifyClient === true,
    });
  } catch {
    return c.json({ receipt: TELEMETRY_UNSPECIFIED_RECEIPT, shouldNotifyClient: false });
  }
});

telemetryRoutes.post('/journey/interaction', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    journeyId?: unknown;
    action?: unknown;
    actionDetails?: unknown;
  };
  if (typeof body.action !== 'string' || !body.action.trim()) {
    return c.json(
      { error: 'action is required.', receipt: { status: 'JOURNEY_RECEIPT_INVALID', message: 'Invalid action' } },
      400
    );
  }
  try {
    const res = await getPlugin().JourneyInteraction(
      {
        journeyId: typeof body.journeyId === 'string' ? body.journeyId : '',
        action: body.action.trim(),
        actionDetails: typeof body.actionDetails === 'string' ? body.actionDetails.trim() : '',
      },
      context.metadata
    );
    return c.json({ receipt: toReceipt(res.receipt) });
  } catch {
    return c.json({ receipt: TELEMETRY_UNSPECIFIED_RECEIPT });
  }
});

telemetryRoutes.post('/journey/end', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    journeyId?: unknown;
    complete?: unknown;
    game?: { win?: unknown; score?: unknown };
  };
  if (typeof body.journeyId !== 'string' || !body.journeyId.trim()) {
    return c.json(
      { error: 'journeyId is required.', receipt: { status: 'JOURNEY_RECEIPT_INVALID', message: 'Invalid journeyId' } },
      400
    );
  }
  const game =
    body.game && typeof body.game === 'object'
      ? {
          win: body.game.win === true,
          score: typeof body.game.score === 'number' && Number.isFinite(body.game.score) ? body.game.score : 0,
        }
      : undefined;
  try {
    const res = await getPlugin().EndJourney(
      {
        journeyId: body.journeyId,
        complete: body.complete === true,
        ...(game ? { game } : {}),
      },
      context.metadata
    );
    return c.json({
      receipt: toReceipt(res.receipt),
      shouldNotifyClient: res.shouldNotifyClient === true,
    });
  } catch {
    return c.json({ receipt: TELEMETRY_UNSPECIFIED_RECEIPT, shouldNotifyClient: false });
  }
});

telemetryRoutes.post('/journey/app-ready', async (c) => {
  try {
    const res = await getPlugin().AppReady({ startupTimeMs: Math.round(performance.now()) }, context.metadata);
    return c.json({ receipt: toReceipt(res.receipt) });
  } catch {
    return c.json({ receipt: TELEMETRY_UNSPECIFIED_RECEIPT });
  }
});
