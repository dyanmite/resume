import type { DeviceKind } from '../shared/types';

export interface DeviceInfo {
  id: string;
  label: string;
}

/**
 * Profile: lets two frames in one browser act as two separate devices (used by /demo).
 * A frame named "resume-profile-b" gets its own device id, IndexedDB and channels.
 * window.name survives in-frame navigation, unlike a query parameter.
 */
export const PROFILE = typeof window !== 'undefined' && window.name.startsWith('resume-profile-') ? window.name.slice('resume-profile-'.length) : '';

/** Namespace a storage key by profile. */
export const pkey = (base: string) => (PROFILE ? `${base}.${PROFILE}` : base);

const KEY = pkey('resume.device');

export function uid(prefix = ''): string {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return prefix + Array.from(bytes, (b) => (b % 36).toString(36)).join('');
}

export function deviceKind(width = window.innerWidth || document.documentElement.clientWidth || screen.width): DeviceKind {
  if (width >= 1280) return 'laptop';
  if (width >= 768) return 'tablet';
  return 'phone';
}

function guessLabel(): string {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /iPad/.test(ua) ? 'iPad' : /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'device';
  return `${browser} on ${os}`;
}

/** One identity per browser profile. `?device=Tablet%20B` renames it (handy for demos). */
export function getDevice(): DeviceInfo {
  let info: DeviceInfo | null = null;
  try {
    info = JSON.parse(localStorage.getItem(KEY) ?? 'null');
  } catch {
    info = null;
  }
  if (!info?.id) info = { id: uid('dev_'), label: guessLabel() };
  const fromUrl = new URLSearchParams(location.search).get('device');
  if (fromUrl) info.label = fromUrl.slice(0, 32);
  localStorage.setItem(KEY, JSON.stringify(info));
  return info;
}

export function renameDevice(label: string): DeviceInfo {
  const info = getDevice();
  info.label = label.trim().slice(0, 32) || info.label;
  localStorage.setItem(KEY, JSON.stringify(info));
  return info;
}
