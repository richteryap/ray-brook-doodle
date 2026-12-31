"use client";

import {
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  Calendar,
  Download,
  Globe,
  KeyRound,
  List,
  Pin,
  PlayCircle,
  Puzzle,
  Share2,
  Shield,
  Smartphone,
} from "lucide-react";

interface HowToUseGuideProps {
  variant: "compact" | "full";
  onGoToSettings?: () => void;
}

const COMPACT_STEPS = [
  {
    number: "1",
    title: "Get Your Secret API Key",
    description:
      "Create an account and copy your personal key from Account → Developer & Data.",
    icon: KeyRound,
  },
  {
    number: "2",
    title: "Install Browser Extension",
    description:
      "1-click Chrome, Brave, Edge (.zip), or Firefox/Zen (.xpi) on desktop, plus +1 manual logging on mobile.",
    icon: Puzzle,
  },
  {
    number: "3",
    title: "Stream & Auto-Log",
    description:
      "Click Log Episode while watching—AniList episode totals & progress sync in real time.",
    icon: PlayCircle,
  },
  {
    number: "4",
    title: "Share Your 8-Digit UID",
    description:
      "Anyone can view your Currently Watching watchlist at /u/<uid> with zero login required.",
    icon: Share2,
  },
];

const ECOSYSTEM_PILLS = [
  { label: "Weekly Release Schedule", icon: Calendar },
  { label: "Public Watchlist", icon: Globe },
  { label: "Android Offline App", icon: Smartphone },
  { label: "Bulk Import & CSV Export", icon: Download },
];

export default function HowToUseGuide({
  variant,
  onGoToSettings,
}: HowToUseGuideProps) {
  if (variant === "compact") {
    return (
      <div className="space-y-6">
        {/* Hero Header */}
        <div className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-slate-900 text-white text-xs font-bold tracking-wide uppercase">
            <span>Ray Brook</span>
          </div>
          <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900">
            How Ray Brook Works
          </h2>
          <p className="text-slate-600 text-base leading-relaxed max-w-xl">
            Log episodes directly from your browser and keep your watchlist,
            weekly release schedule, and watch history synced in real time
            across mobile and web.
          </p>
        </div>

        {/* 4-Step Numbered Workflow Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {COMPACT_STEPS.map((step) => {
            const Icon = step.icon;
            return (
              <div
                key={step.number}
                className="bg-white rounded-2xl border border-slate-100 shadow-[0_2px_10px_-3px_rgba(0,0,0,0.04)] p-4 flex flex-col gap-2.5"
              >
                <div className="flex items-center justify-between">
                  <span className="w-7 h-7 rounded-full bg-slate-900 text-white text-xs font-bold flex items-center justify-center shrink-0">
                    {step.number}
                  </span>
                  <div className="w-8 h-8 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-center text-slate-600">
                    <Icon className="w-4 h-4" />
                  </div>
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    {step.title}
                  </h3>
                  <p className="text-xs leading-relaxed text-slate-500 mt-1">
                    {step.description}
                  </p>
                </div>
              </div>
            );
          })}
        </div>

        {/* Compact Ecosystem Pill Grid */}
        <div className="flex flex-wrap gap-2 pt-1">
          {ECOSYSTEM_PILLS.map((pill) => {
            const Icon = pill.icon;
            return (
              <div
                key={pill.label}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white border border-slate-200 text-xs font-semibold text-slate-700 shadow-sm"
              >
                <Icon className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>{pill.label}</span>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Welcome Card */}
      <div className="bg-slate-50 rounded-2xl border border-slate-100 p-5">
        <h2 className="text-lg font-bold text-slate-900 mb-1.5">
          Welcome to Ray Brook
        </h2>
        <p className="text-sm leading-relaxed text-slate-600">
          A media stream tracker and logging ecosystem. Log episodes directly
          from your browser and sync your watchlist in real time across mobile
          and web.
        </p>
      </div>

      {/* Section 1: Browser Extension */}
      <section className="bg-slate-50 rounded-2xl border border-slate-100 p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-900">
            Browser Extension
          </h2>
          <span className="px-2.5 py-0.5 rounded-full bg-slate-900 text-white text-[11px] font-bold uppercase tracking-wider shrink-0">
            Recommended
          </span>
        </div>

        {/* Pin Extension Callout */}
        <div className="bg-amber-50 border border-amber-200/70 rounded-xl p-3.5 flex items-start gap-2.5">
          <Pin className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="text-xs font-bold text-amber-900 mb-0.5">
              Pin to Your Toolbar
            </p>
            <p className="text-xs leading-relaxed text-amber-800">
              After installing, click the puzzle icon in your browser and pin
              Ray Brook so it&apos;s always ready while streaming.
            </p>
          </div>
        </div>

        {/* Extension Steps */}
        <div className="space-y-4">
          {/* Step 1 */}
          <div className="flex items-start gap-3">
            <span className="w-6 h-6 rounded-full bg-slate-900 text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
              1
            </span>
            <div className="flex-1">
              <p className="text-sm font-bold text-slate-900">
                Copy Your Secret API Key
              </p>
              <p className="text-xs leading-relaxed text-slate-600 mt-0.5">
                Go to User Settings → Developer &amp; Data and click the reveal
                button to copy your secret Extension API Key.
              </p>
              {onGoToSettings && (
                <button
                  type="button"
                  onClick={onGoToSettings}
                  className="mt-2.5 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-bold text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  <span>Jump to API Key</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Step 2 */}
          <div className="flex items-start gap-3">
            <span className="w-6 h-6 rounded-full bg-slate-900 text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
              2
            </span>
            <div className="flex-1">
              <p className="text-sm font-bold text-slate-900">
                Install the Extension
              </p>
              <ul className="text-xs leading-relaxed text-slate-600 mt-1 space-y-1">
                <li>
                  • <strong className="text-slate-800">Chrome / Brave / Edge:</strong>{" "}
                  Download the <code className="font-mono text-slate-800">.zip</code>, open{" "}
                  <code className="font-mono text-slate-800">chrome://extensions</code>, enable Developer mode, and click &ldquo;Load unpacked&rdquo;.
                </li>
                <li>
                  • <strong className="text-slate-800">Firefox / Zen Browser:</strong>{" "}
                  Download the <code className="font-mono text-slate-800">.xpi</code>, open{" "}
                  <code className="font-mono text-slate-800">about:addons</code>, click the gear icon → &ldquo;Install Add-on From File...&rdquo;.
                </li>
              </ul>
            </div>
          </div>

          {/* Step 3 */}
          <div className="flex items-start gap-3">
            <span className="w-6 h-6 rounded-full bg-slate-900 text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
              3
            </span>
            <div className="flex-1">
              <p className="text-sm font-bold text-slate-900">Save Your Key</p>
              <p className="text-xs leading-relaxed text-slate-600 mt-0.5">
                Click your pinned Ray Brook icon, paste your API key into the
                field, and click &ldquo;Save Key&rdquo;.
              </p>
            </div>
          </div>

          {/* Step 4 */}
          <div className="flex items-start gap-3">
            <span className="w-6 h-6 rounded-full bg-slate-900 text-white text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
              4
            </span>
            <div className="flex-1">
              <p className="text-sm font-bold text-slate-900">
                Stream &amp; Log With 1 Click
              </p>
              <p className="text-xs leading-relaxed text-slate-600 mt-0.5">
                While streaming on a supported page, open the extension and
                click &ldquo;Log Episode&rdquo;. It only inspects the active tab
                on click—title, episode, and total episodes via AniList are
                synced directly to your cloud.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Bookmarklet */}
      <section className="bg-slate-50 rounded-2xl border border-slate-100 p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-900">Bookmarklet</h2>
          <span className="px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-bold uppercase tracking-wider shrink-0">
            Legacy · Caution
          </span>
        </div>

        <div className="bg-amber-50 border border-amber-200/70 rounded-xl p-3.5 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="text-xs font-bold text-amber-900 mb-0.5">
              Security Caution
            </p>
            <p className="text-xs leading-relaxed text-amber-800">
              Bookmarklets store your API key in plaintext inside the bookmark
              URL and execute inside the streaming page&apos;s JavaScript
              context, where untrusted page scripts could read it. Prefer the{" "}
              <strong>Browser Extension</strong> on desktop or{" "}
              <strong>+1 manual logging</strong> in the mobile app, and rotate
              your API key in User Settings if it is ever exposed.
            </p>
          </div>
        </div>

        <p className="text-xs leading-relaxed text-slate-600">
          A single-click bookmark shortcut that logs episodes from any browser
          (desktop or mobile) without installing extensions.
        </p>

        <ol className="space-y-2.5 text-xs leading-relaxed text-slate-600">
          <li className="flex items-start gap-2">
            <span className="font-bold text-slate-400 shrink-0">1.</span>
            <span>
              Create a new bookmark in your browser and name it{" "}
              <strong className="text-slate-900">Log Ray Brook</strong>.
            </span>
          </li>
          <li className="flex items-start gap-2">
            <span className="font-bold text-slate-400 shrink-0">2.</span>
            <span>
              Copy the snippet from{" "}
              <code className="font-mono text-slate-900">bookmarklet.txt</code>{" "}
              and replace{" "}
              <code className="font-mono text-slate-900">
                &apos;YOUR_SECRET_PROFILE_API_KEY&apos;
              </code>{" "}
              with your actual key.
            </span>
          </li>
          <li className="flex items-start gap-2">
            <span className="font-bold text-slate-400 shrink-0">3.</span>
            <span>
              Paste the code into the bookmark URL field and save. Click it
              anytime while watching an episode to beam your progress.
            </span>
          </li>
        </ol>
      </section>

      {/* Section 3: Ecosystem Features */}
      <section className="bg-slate-50 rounded-2xl border border-slate-100 p-5 space-y-4">
        <h2 className="text-base font-bold text-slate-900">
          Ecosystem Features
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="flex items-start gap-3">
            <div className="w-8 h-8 rounded-xl bg-white border border-slate-200 flex items-center justify-center shrink-0 mt-0.5">
              <Globe className="w-4 h-4 text-slate-700" />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-900">
                Public Watchlist (No Login Required)
              </p>
              <p className="text-xs leading-relaxed text-slate-600 mt-0.5">
                Share your 8-digit Public UID with friends. Anyone can visit{" "}
                <code className="font-mono text-slate-800">/u/&lt;uid&gt;</code>{" "}
                to see your Currently Watching watchlist (with manual Refresh)
                without an account — your archived Library stays private.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <div className="w-8 h-8 rounded-xl bg-white border border-slate-200 flex items-center justify-center shrink-0 mt-0.5">
              <Calendar className="w-4 h-4 text-slate-700" />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-900">
                Weekly Release Schedule
              </p>
              <p className="text-xs leading-relaxed text-slate-600 mt-0.5">
                Ongoing shows automatically group from Today through the week
                with local broadcast times sourced from AniList.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <div className="w-8 h-8 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center shrink-0 mt-0.5">
              <List className="w-4 h-4 text-blue-600" />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-900">Logs</p>
              <p className="text-xs leading-relaxed text-slate-600 mt-0.5">
                Chronological history of your 100 most recent streamed episodes
                with exact timestamps and episode counts.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <div className="w-8 h-8 rounded-xl bg-teal-50 border border-teal-100 flex items-center justify-center shrink-0 mt-0.5">
              <BookOpen className="w-4 h-4 text-teal-600" />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-900">Library</p>
              <p className="text-xs leading-relaxed text-slate-600 mt-0.5">
                Alphabetical cloud archive with media format tags, media-type
                filters (All, Series, Movies, OVAs), bulk CSV/paste import with
                background AniList enrichment, manual Match with 2-step
                confirmation (updating to canonical AniList titles), TV-default tie confirmation, and
                1-click duplicate removal.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 md:col-span-2">
            <div className="w-8 h-8 rounded-xl bg-white border border-slate-200 flex items-center justify-center shrink-0 mt-0.5">
              <Shield className="w-4 h-4 text-slate-600" />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-900">
                Data Ownership &amp; Key Rotation
              </p>
              <p className="text-xs leading-relaxed text-slate-600 mt-0.5">
                Use separate formula-sanitized Export Library and Export Logs
                CSV downloads or Import Data (up to 2 MB / 2,500 rows) anytime
                from User Settings, and instantly regenerate your secret API key
                if it is ever compromised.
              </p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
