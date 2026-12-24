import { cache } from "react";
import type { Metadata } from "next";
import { supabase } from "@/lib/supabase";
import DashboardView, { type Show } from "@/components/DashboardView";

interface Props {
  params: Promise<{ uid: string }>;
}

interface PublicWatchlistResult {
  status: "ok" | "invalid" | "not_found";
  userId: string | null;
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
        userId: null,
        displayName: "",
        shows: [],
      };
    }

    const numUid = parseInt(trimmed, 10);
    if (!Number.isSafeInteger(numUid)) {
      return {
        status: "invalid",
        userId: null,
        displayName: "",
        shows: [],
      };
    }

    const { data: profileData, error: profileErr } = await supabase.rpc(
      "get_public_profile",
      { p_uid: numUid },
    );

    if (profileErr) {
      return {
        status: "not_found",
        userId: null,
        displayName: "",
        shows: [],
        errorMessage: profileErr.message || "Failed to load profile.",
      };
    }

    if (!profileData || profileData.length === 0) {
      return {
        status: "not_found",
        userId: null,
        displayName: "",
        shows: [],
      };
    }

    const profile = profileData[0];
    const userId = String(profile.user_id);
    const displayName = profile.display_name || `User ${trimmed}`;

    const { data: showsData } = await supabase
      .from("active_shows")
      .select("id, show_name, latest_episode, total_episodes, updated_at")
      .eq("user_id", userId)
      .eq("is_archived", false)
      .order("updated_at", { ascending: false });

    return {
      status: "ok",
      userId,
      displayName,
      shows: (showsData as Show[]) || [],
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
      initialUserId={data.userId}
      initialProfileName={data.displayName}
      initialShows={data.shows}
      initialError={errorMsg}
    />
  );
}
