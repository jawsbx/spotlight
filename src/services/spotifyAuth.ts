const TOKEN_STORAGE_KEY = 'spotlight_spotify_tokens_v1';
const VERIFIER_STORAGE_KEY = 'spotlight_pkce_verifier';
const CLIENT_ID_STORAGE_KEY = 'spotlight_pkce_client_id';

const SPOTIFY_SCOPES = [
  'user-read-currently-playing',
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-read-private',
].join(' ');

export interface SpotifyTokenBundle {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  clientId: string;
}

export function getRedirectUri(): string {
  const url = new URL(window.location.href);
  return `${url.origin}${url.pathname}`;
}

function generateRandomString(length: number): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const values = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(values, (v) => chars[v % chars.length]).join('');
}

async function sha256Base64Url(plain: string): Promise<string> {
  const encoded = new TextEncoder().encode(plain);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  const bytes = new Uint8Array(digest);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function loadStoredTokens(): SpotifyTokenBundle | null {
  try {
    const raw = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as SpotifyTokenBundle;
  } catch {
    return null;
  }
}

export function clearStoredTokens(): void {
  localStorage.removeItem(TOKEN_STORAGE_KEY);
}

export async function beginSpotifyLogin(clientId: string): Promise<void> {
  const trimmed = clientId.trim();
  if (!trimmed) {
    throw new Error('Please enter your Spotify App Client ID first.');
  }

  const verifier = generateRandomString(64);
  const challenge = await sha256Base64Url(verifier);
  sessionStorage.setItem(VERIFIER_STORAGE_KEY, verifier);
  sessionStorage.setItem(CLIENT_ID_STORAGE_KEY, trimmed);

  const params = new URLSearchParams({
    client_id: trimmed,
    response_type: 'code',
    redirect_uri: getRedirectUri(),
    code_challenge_method: 'S256',
    code_challenge: challenge,
    scope: SPOTIFY_SCOPES,
  });

  window.location.href = `https://accounts.spotify.com/authorize?${params.toString()}`;
}

export async function completeSpotifyCallbackIfPresent(): Promise<SpotifyTokenBundle | null> {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  const error = params.get('error');

  if (error) {
    window.history.replaceState({}, document.title, window.location.pathname);
    throw new Error(`Spotify sign-in cancelled: ${error}`);
  }

  if (!code) return null;

  const verifier = sessionStorage.getItem(VERIFIER_STORAGE_KEY);
  const clientId = sessionStorage.getItem(CLIENT_ID_STORAGE_KEY);
  sessionStorage.removeItem(VERIFIER_STORAGE_KEY);
  sessionStorage.removeItem(CLIENT_ID_STORAGE_KEY);

  // Clean URL immediately
  window.history.replaceState({}, document.title, window.location.pathname);

  if (!verifier || !clientId) {
    throw new Error('PKCE session expired. Please try connecting to Spotify again.');
  }

  const body = new URLSearchParams({
    client_id: clientId,
    grant_type: 'authorization_code',
    code,
    redirect_uri: getRedirectUri(),
    code_verifier: verifier,
  });

  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Spotify token exchange failed (${res.status}): ${text}`);
  }

  const data = (await res.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
  };

  const bundle: SpotifyTokenBundle = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + (data.expires_in - 60) * 1000,
    clientId,
  };

  localStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify(bundle));
  return bundle;
}

export async function getValidSpotifyAccessToken(): Promise<string | null> {
  const tokens = loadStoredTokens();
  if (!tokens) return null;

  if (Date.now() < tokens.expiresAt) {
    return tokens.accessToken;
  }

  if (!tokens.refreshToken) {
    clearStoredTokens();
    return null;
  }

  const body = new URLSearchParams({
    client_id: tokens.clientId,
    grant_type: 'refresh_token',
    refresh_token: tokens.refreshToken,
  });

  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  if (!res.ok) {
    clearStoredTokens();
    return null;
  }

  const data = (await res.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
  };

  const updated: SpotifyTokenBundle = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? tokens.refreshToken,
    expiresAt: Date.now() + (data.expires_in - 60) * 1000,
    clientId: tokens.clientId,
  };

  localStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify(updated));
  return updated.accessToken;
}
