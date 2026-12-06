import { auth } from '../lib/firebase';

/**
 * Holds the TalkSasa Server Bearer token strictly in JS memory (never localStorage/sessionStorage).
 */
let talkSasaBearerToken: string | null = null;

export function setTalkSasaToken(token: string | null): void {
  talkSasaBearerToken = token;
}

export function getTalkSasaToken(): string | null {
  return talkSasaBearerToken;
}

export function clearTalkSasaToken(): void {
  talkSasaBearerToken = null;
}

/**
 * Returns the active operator Bearer token (TalkSasa server token first, Firebase token fallback).
 */
export async function getActiveOperatorToken(): Promise<string> {
  if (talkSasaBearerToken) {
    return talkSasaBearerToken;
  }
  const fbUser = auth.currentUser;
  if (fbUser) {
    return fbUser.getIdToken();
  }
  throw new Error('Please sign in to TalkSasa server to perform this action.');
}
