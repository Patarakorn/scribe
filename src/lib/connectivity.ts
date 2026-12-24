import * as Network from 'expo-network';
import { useSyncExternalStore } from 'react';

// Whether the phone can reach the internet. One value for the whole app, so the outbox and the
// screens agree. Test builds can pretend to be offline, because a simulator always has the Mac's network.

let reachable = true;
let pretendOffline = false;
const listeners = new Set<() => void>();

const read = () => reachable && !pretendOffline;
let last = read();

function publish() {
  const next = read();
  if (next === last) return;
  last = next;
  listeners.forEach((listener) => listener());
}

function fromState(state: Network.NetworkState) {
  // Unknown counts as online: a request that fails says so soon enough.
  reachable = state.isConnected !== false && state.isInternetReachable !== false;
  publish();
}

let started = false;
function start() {
  if (started) return;
  started = true;
  Network.getNetworkStateAsync().then(fromState).catch(() => undefined);
  Network.addNetworkStateListener(fromState);
}

export function isOnline(): boolean {
  start();
  return read();
}

export function onConnectivity(listener: () => void): () => void {
  start();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useOnline(): boolean {
  return useSyncExternalStore(onConnectivity, isOnline);
}

/** Test builds only. */
export function setPretendOffline(value: boolean) {
  pretendOffline = value;
  publish();
}

export function isPretendingOffline(): boolean {
  return pretendOffline;
}
