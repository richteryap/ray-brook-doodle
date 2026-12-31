import { cache } from "react";
import type { Metadata } from "next";
import { supabase } from "@/lib/supabase";
import DashboardView, { type Show } from "@/components/DashboardView";

interface Props {
  params: Promise<{ uid: string }>;
}

interface PublicWatchlistRpcPayload {
  display_name?: string | null;
  shows?: Show[] | null;
}

interface PublicWatchlistResult {
  status: "ok" | "invalid" | "not_found";
  displayName: string;
  shows: Show[];
  errorMessage?: string;
}

const getPublicWatchlistData = cache(
  async (uid: string): Promise<PublicWatchlistResult> => {
    const trimmed = uid.trim();
    if (!/^\d+$/.test(trimmed)) {
      return {
        status: "invalid",
        displayName: "",
        shows: [],
      };
    }

    const numUid = parseInt(trimmed, 10);
    if (!Number.isSafeInteger(numUid) || numUid <= 0) {
      return {
        status: "invalid",
        displayName: "",
        shows: [],
      };
    }

    const { data, error } = await supabase.rpc("get_public_watchlist", {
      p_uid: numUid,
    });

    if (error) {
      return {
        status: "not_found",
        displayName: "",
        shows: [],
        errorMessage:
          "Unable to load watchlist right now. Please try again later.",
      };
    }

    if (!data) {
      return {
        status: "not_found",
        displayName: "",
        shows: [],
      };
    }

    const payload = data as PublicWatchlistRpcPayload;
    const displayName = payload.display_name?.trim() || `User ${trimmed}`;
    const shows = Array.isArray(payload.shows) ? payload.shows : [];

    return {
      status: "ok",
      displayName,
      shows,
    };
  },
);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { uid } = await params;
  const data = await getPublicWatchlistData(uid);

  if (data.status === "invalid") {
    return { title: "Invalid Profile | Ray Brook" };
  }

  if (data.status === "not_found") {
    return { title: "User Not Found | Ray Brook" };
  }

  const name = data.displayName || `User ${uid}`;
  return {
    title: `${name}'s Watchlist | Ray Brook`,
    description: `Track active anime and viewing progress for ${name}.`,
    openGraph: {
      title: `${name}'s Watchlist | Ray Brook`,
      description: `Track active anime and viewing progress for ${name}.`,
      images: ["/logo.png"],
    },
    twitter: {
      card: "summary",
      title: `${name}'s Watchlist | Ray Brook`,
      description: `Track active anime and viewing progress for ${name}.`,
    },
  };
}

export default async function PublicWatchlistPage({ params }: Props) {
  const { uid } = await params;
  const data = await getPublicWatchlistData(uid);

  const errorMsg =
    data.status === "invalid"
      ? "Invalid Profile ID"
      : data.status === "not_found"
        ? data.errorMessage || "User not found"
        : null;

  return (
    <DashboardView
      key={uid}
      initialUid={uid}
      initialProfileName={data.displayName}
      initialShows={data.shows}
      initialError={errorMsg}
    />
  );
}
