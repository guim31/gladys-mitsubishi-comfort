// -----------------------------------------------------------------------------
// Registers every SDK handler on a GladysIntegration (or the SDK's fake) and
// returns the hub, so index.js stays a few lines and the tests drive the very
// same wiring.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { normalizeConfig } from './config.js';
import { KumoHub } from './hub.js';
import { KumoClient } from './kumo/client.js';
import { SCENE_ACTIONS } from './scenes.js';
import { Store } from './store.js';
import { ActionFailure, INIT_FAILED, searchMessage } from './texts.js';
import { WIDGETS } from './widgets.js';

const logger = createLogger({ name: 'kumo-app' });

/**
 * @param {object} gladys GladysIntegration instance
 * @param {object} [options] test seams: store, client, createCloud, timers, timings, now
 */
export function registerHandlers(gladys, options = {}) {
  const hub = new KumoHub({
    gladys,
    store: options.store ?? new Store(),
    client: options.client ?? new KumoClient(),
    createCloud: options.createCloud,
    timers: options.timers ?? true,
    timings: options.timings,
    now: options.now,
  });

  // Resolved once the hub has started; every handler waits for it, so a
  // command arriving during the first probe is not lost.
  let resolveReady;
  const ready = new Promise((resolve) => {
    resolveReady = resolve;
  });
  let started = false;
  const whenReady =
    (fn) =>
    async (...args) => {
      await ready;
      return fn(...args);
    };

  gladys.on('connected', async () => {
    try {
      const config = normalizeConfig(await gladys.getConfig());
      if (started) {
        // A reconnection (Gladys restarted): re-sync what Gladys may have lost.
        await hub.resync(config);
        return;
      }
      started = true;
      await hub.start(config);
    } catch (err) {
      logger.error('Initialization failed', err);
      await gladys.setConnectionStatus(false, INIT_FAILED).catch(() => {});
    } finally {
      resolveReady();
    }
  });

  gladys.onScanRequest(whenReady(() => hub.rediscover()));

  gladys.onSetValue(whenReady((device, feature, value) => hub.setValue(device, feature, value)));

  // The hub reads the units by its own timer; this only serves a Gladys that
  // polls, and is skipped while the timer runs.
  gladys.onPoll(whenReady((device) => hub.onPoll(device)));

  gladys.onDeviceCreated(whenReady((device) => hub.onDeviceCreated(device)));
  // The widget shows the names given in Gladys.
  gladys.onDeviceUpdated(whenReady(() => hub.requestWidgetRefresh()));
  gladys.onDeviceDeleted(whenReady(() => hub.requestWidgetRefresh()));

  gladys.onConfigUpdated(
    whenReady(async (newConfig) => {
      await hub.reconfigure(normalizeConfig(newConfig));
    }),
  );

  gladys.onAction(
    'search',
    whenReady(async () => {
      logger.info('Search for Mitsubishi indoor units');
      // An explicit search asks the Kumo cloud again, when an account is set.
      await hub.rediscover({ forceCloud: true });
      const summary = hub.summary();
      const message = searchMessage(summary);
      if (!summary.devices.some((device) => device.reachable)) {
        throw new ActionFailure(message);
      }
      return message;
    }),
  );

  for (const [key, handler] of Object.entries(SCENE_ACTIONS)) {
    gladys.onSceneAction(
      key,
      whenReady((fields) => handler(hub, { fields })),
    );
  }

  for (const [key, widget] of Object.entries(WIDGETS)) {
    gladys.onWidgetGet(
      key,
      whenReady((request) => widget.get(hub, request)),
    );
    gladys.onWidgetAction(
      key,
      whenReady((actionKey, params, context = {}) =>
        widget.action(hub, { actionKey, params, ...context }),
      ),
    );
  }

  return {
    hub,
    ready,
    stop: () => hub.stop(),
  };
}
