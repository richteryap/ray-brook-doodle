export default function PublicWatchlistLoading() {
  const skeletonGroups = [
    { rows: 3, headerWidth: "w-28", isToday: true },
    { rows: 4, headerWidth: "w-32", isToday: false },
  ];

  return (
    <div className="min-h-screen bg-[#FAFAFA] font-sans text-slate-800 flex flex-col">
      {/* Top Navigation Skeleton */}
      <header className="bg-white border-b border-slate-200 px-8 py-2 flex items-center justify-between sticky top-0 z-40">
        <div className="flex items-center gap-2">
          <div className="w-12 h-12 rounded-lg bg-slate-200/70 animate-pulse" />
          <div className="h-6 w-28 rounded-md bg-slate-200 animate-pulse" />
        </div>

        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-full bg-slate-100 animate-pulse" />
          <div className="w-9 h-9 rounded-full bg-slate-100 animate-pulse" />
          <div className="w-9 h-9 rounded-full bg-slate-200/80 animate-pulse ml-1" />
        </div>
      </header>

      {/* Main Content Skeleton */}
      <main className="max-w-[1750px] mx-auto px-8 py-4 w-full flex-1">
        {/* Title & Controls Row */}
        <div className="mb-4 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="space-y-2">
              <div className="h-9 w-64 rounded-lg bg-slate-200 animate-pulse" />
              <div className="h-4 w-44 rounded bg-slate-200/70 animate-pulse" />
            </div>
            <div className="w-9 h-9 rounded-xl bg-slate-200/70 animate-pulse" />
            <div className="w-9 h-9 rounded-xl bg-slate-200/70 animate-pulse" />
          </div>

          <div className="flex items-center gap-3 flex-wrap sm:flex-nowrap justify-end">
            <div className="h-10 w-64 sm:w-72 rounded-xl bg-white border border-slate-200 p-2.5 flex items-center">
              <div className="h-4 w-32 rounded bg-slate-200/80 animate-pulse" />
            </div>
            <div className="h-10 w-52 rounded-xl bg-slate-200/60 animate-pulse" />
            <div className="hidden sm:block h-10 w-40 rounded-lg bg-slate-200/70 animate-pulse" />
          </div>
        </div>

        {/* Day Group Cards Skeleton */}
        <div className="space-y-4">
          {skeletonGroups.map((group, groupIdx) => (
            <div
              key={groupIdx}
              className="bg-white rounded-2xl shadow-[0_2px_10px_-3px_rgba(0,0,0,0.05)] border border-slate-100 overflow-hidden"
            >
              <div className="px-6 py-3 border-b border-slate-100 flex items-center justify-between">
                <div
                  className={`h-6 ${group.headerWidth} rounded-full animate-pulse ${
                    group.isToday ? "bg-slate-800/80" : "bg-slate-200"
                  }`}
                />
                <div className="h-4 w-16 rounded bg-slate-200/70 animate-pulse" />
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse whitespace-nowrap">
                  <thead>
                    <tr className="bg-slate-200/50 border-b border-slate-100 text-xs uppercase tracking-wider text-slate-400">
                      <th className="py-3 pl-8 pr-2 font-semibold w-16">#</th>
                      <th className="py-3 px-2 font-semibold">Title</th>
                      <th className="py-3 px-2 font-semibold text-center">Progress</th>
                      <th className="py-3 px-2 font-semibold text-center">Next Episode</th>
                      <th className="py-3 px-2 font-semibold text-center">Release Time</th>
                      <th className="py-3 px-2 font-semibold text-center">Last Watched</th>
                      <th className="py-3 pl-2 pr-6 font-semibold text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {Array.from({ length: group.rows }).map((_, rowIdx) => (
                      <tr key={rowIdx} className="even:bg-slate-200/30">
                        <td className="py-3 pl-8 pr-2">
                          <div className="h-4 w-4 rounded bg-slate-200 animate-pulse" />
                        </td>
                        <td className="py-3 px-2">
                          <div className="h-4 w-56 rounded bg-slate-200 animate-pulse" />
                        </td>
                        <td className="py-3 px-2">
                          <div className="h-4 w-16 rounded bg-slate-200 animate-pulse mx-auto" />
                        </td>
                        <td className="py-3 px-2">
                          <div className="h-4 w-20 rounded bg-slate-200 animate-pulse mx-auto" />
                        </td>
                        <td className="py-3 px-2">
                          <div className="h-4 w-16 rounded bg-slate-200 animate-pulse mx-auto" />
                        </td>
                        <td className="py-3 px-2">
                          <div className="h-4 w-36 rounded bg-slate-200 animate-pulse mx-auto" />
                        </td>
                        <td className="py-3 pl-2 pr-6">
                          <div className="h-6 w-20 rounded-full bg-slate-200 animate-pulse mx-auto" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
