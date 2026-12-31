"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let supabaseClient: SupabaseClient | null = null;

function parseUrls(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((url) => url.trim())
    .filter(Boolean);
}

export function getSupabaseBrowserClient(): SupabaseClient {
  if (supabaseClient) return supabaseClient;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )?.trim();

  if (!url || !key) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"
    );
  }

  supabaseClient = createClient(url, key);
  return supabaseClient;
}

export function getRtcConfig(): RTCConfiguration {
  const stunUrls = parseUrls(process.env.NEXT_PUBLIC_STUN_URLS);
  const iceServers: RTCIceServer[] = [
    {
      urls:
        stunUrls.length > 0
          ? stunUrls
          : [
              "stun:stun.l.google.com:19302",
              "stun:global.stun.twilio.com:3478",
            ],
    },
  ];

  const turnUrls = parseUrls(process.env.NEXT_PUBLIC_TURN_URL);
  if (turnUrls.length > 0) {
    const turnServer: RTCIceServer = { urls: turnUrls };
    const username = process.env.NEXT_PUBLIC_TURN_USERNAME?.trim();
    const credential = process.env.NEXT_PUBLIC_TURN_CREDENTIAL?.trim();

    if (username) turnServer.username = username;
    if (credential) turnServer.credential = credential;

    iceServers.push(turnServer);
  }

  return {
    iceServers,
    iceTransportPolicy:
      process.env.NEXT_PUBLIC_RTC_RELAY_ONLY === "true" ? "relay" : "all",
  };
}