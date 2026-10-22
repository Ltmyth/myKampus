'use client';

export function CardSkeleton() {
  return (
    <div className="green-card rounded-2xl p-5 border border-slate-200/80 shadow-2xs space-y-4 animate-pulse bg-white">
      <div className="flex items-center justify-between">
        <div className="h-5 w-24 bg-slate-200/80 rounded-md"></div>
        <div className="h-5 w-20 bg-slate-200/80 rounded-full"></div>
      </div>
      <div className="space-y-2">
        <div className="h-5 w-3/4 bg-slate-200 rounded-md"></div>
        <div className="h-3.5 w-1/2 bg-slate-100 rounded-md"></div>
      </div>
      <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100">
        <div className="h-8 bg-slate-100/90 rounded-lg"></div>
        <div className="h-8 bg-slate-100/90 rounded-lg"></div>
      </div>
      <div className="h-9 w-full bg-slate-200/80 rounded-xl mt-3"></div>
    </div>
  );
}

export function GridSkeleton({ count = 6 }) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 animate-fade-in">
      {Array.from({ length: count }).map((_, i) => (
        <CardSkeleton key={i} />
      ))}
    </div>
  );
}

export function TableRowSkeleton({ cols = 5 }) {
  return (
    <tr className="animate-pulse">
      {Array.from({ length: cols }).map((_, i) => (
        <td key={i} className="px-4 py-3.5">
          <div className="h-3.5 bg-slate-200/80 rounded w-4/5"></div>
        </td>
      ))}
    </tr>
  );
}

export function TableSkeleton({ rows = 6, cols = 5 }) {
  return (
    <div className="overflow-x-auto border border-slate-200 rounded-xl bg-white animate-fade-in shadow-2xs">
      <table className="w-full text-left text-xs border-collapse">
        <thead>
          <tr className="bg-slate-50 border-b border-slate-200">
            {Array.from({ length: cols }).map((_, i) => (
              <th key={i} className="px-4 py-3">
                <div className="h-3.5 w-20 bg-slate-200 rounded"></div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {Array.from({ length: rows }).map((_, i) => (
            <TableRowSkeleton key={i} cols={cols} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ScorecardSkeleton() {
  return (
    <div className="max-w-4xl mx-auto py-8 space-y-6 animate-pulse">
      {/* Header bar skeleton */}
      <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="space-y-2">
            <div className="h-6 w-64 bg-slate-200 rounded-lg"></div>
            <div className="h-4 w-40 bg-slate-100 rounded"></div>
          </div>
          <div className="h-8 w-28 bg-emerald-100/60 rounded-xl"></div>
        </div>

        {/* Big Score Summary Banner */}
        <div className="bg-gradient-to-r from-slate-100 via-slate-50 to-slate-100 rounded-2xl p-6 flex flex-col md:flex-row items-center justify-between gap-6 border border-slate-200">
          <div className="flex items-center space-x-4">
            <div className="w-20 h-20 bg-slate-200 rounded-2xl"></div>
            <div className="space-y-2">
              <div className="h-7 w-32 bg-slate-300 rounded-lg"></div>
              <div className="h-4 w-48 bg-slate-200 rounded"></div>
            </div>
          </div>
          <div className="flex gap-3">
            <div className="h-10 w-28 bg-slate-200 rounded-xl"></div>
            <div className="h-10 w-32 bg-slate-200 rounded-xl"></div>
          </div>
        </div>
      </div>

      {/* Breakdown Cards Skeleton */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {[1, 2, 3].map((n) => (
          <div key={n} className="bg-white p-5 rounded-2xl border border-slate-200 space-y-2">
            <div className="h-3 w-20 bg-slate-200 rounded"></div>
            <div className="h-6 w-16 bg-slate-300 rounded"></div>
          </div>
        ))}
      </div>

      {/* Question Details List Skeleton */}
      <div className="bg-white rounded-3xl p-6 border border-slate-200 space-y-4">
        <div className="h-4 w-40 bg-slate-200 rounded"></div>
        <div className="space-y-3">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="p-4 bg-slate-50 rounded-xl border border-slate-100 space-y-2">
              <div className="h-4 w-3/4 bg-slate-200 rounded"></div>
              <div className="h-3 w-1/2 bg-slate-100 rounded"></div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function AssessmentRunnerSkeleton() {
  return (
    <div className="max-w-4xl mx-auto py-6 space-y-6 animate-pulse">
      {/* Top Security & Timer Bar */}
      <div className="bg-slate-900 rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-between gap-4 text-white shadow-lg">
        <div className="flex items-center space-x-3">
          <div className="w-8 h-8 bg-slate-800 rounded-lg"></div>
          <div className="space-y-1">
            <div className="h-4 w-40 bg-slate-700 rounded"></div>
            <div className="h-3 w-24 bg-slate-800 rounded"></div>
          </div>
        </div>
        <div className="flex items-center space-x-3">
          <div className="h-9 w-28 bg-emerald-900/60 rounded-xl border border-emerald-700/50"></div>
          <div className="h-9 w-32 bg-slate-800 rounded-xl"></div>
        </div>
      </div>

      {/* Main Question Card Skeleton */}
      <div className="bg-white rounded-3xl p-6 md:p-8 border border-slate-200 shadow-sm space-y-6">
        <div className="flex items-center justify-between border-b border-slate-100 pb-4">
          <div className="h-5 w-32 bg-slate-200 rounded-lg"></div>
          <div className="h-6 w-20 bg-slate-100 rounded-full"></div>
        </div>

        <div className="space-y-3">
          <div className="h-5 w-full bg-slate-200 rounded"></div>
          <div className="h-5 w-4/5 bg-slate-200 rounded"></div>
          <div className="h-5 w-2/3 bg-slate-100 rounded"></div>
        </div>

        {/* 4 Option Blocks */}
        <div className="space-y-3 pt-2">
          {[1, 2, 3, 4].map((opt) => (
            <div key={opt} className="p-4 rounded-xl border border-slate-200 bg-slate-50 flex items-center space-x-3">
              <div className="w-5 h-5 rounded-full bg-slate-200"></div>
              <div className="h-4 w-3/5 bg-slate-200 rounded"></div>
            </div>
          ))}
        </div>

        {/* Navigation Actions */}
        <div className="flex items-center justify-between pt-4 border-t border-slate-100">
          <div className="h-10 w-24 bg-slate-100 rounded-xl"></div>
          <div className="flex space-x-3">
            <div className="h-10 w-28 bg-slate-100 rounded-xl"></div>
            <div className="h-10 w-32 bg-emerald-100 rounded-xl"></div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function WorkspaceSkeleton() {
  return (
    <div className="flex h-screen bg-slate-50 overflow-hidden animate-pulse">
      {/* Sidebar Skeleton */}
      <aside className="w-64 bg-slate-900 text-white flex flex-col justify-between p-4 hidden md:flex shrink-0">
        <div className="space-y-6">
          <div className="flex items-center space-x-3 px-2 pt-2">
            <div className="w-9 h-9 bg-slate-800 rounded-xl"></div>
            <div className="space-y-1.5">
              <div className="h-4 w-28 bg-slate-800 rounded"></div>
              <div className="h-2.5 w-16 bg-slate-850 rounded"></div>
            </div>
          </div>

          <div className="space-y-2 pt-4">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className="h-9 rounded-xl bg-slate-800/60 px-3 flex items-center space-x-3">
                <div className="w-4 h-4 bg-slate-750 rounded"></div>
                <div className="h-3 w-28 bg-slate-750 rounded"></div>
              </div>
            ))}
          </div>
        </div>

        <div className="p-2 border-t border-slate-800">
          <div className="h-10 bg-slate-800/80 rounded-xl"></div>
        </div>
      </aside>

      {/* Main Content Skeleton */}
      <div className="flex-1 flex flex-col min-w-0 overflow-y-auto">
        <header className="h-16 bg-white border-b border-slate-200 flex items-center justify-between px-6 shrink-0">
          <div className="h-5 w-48 bg-slate-200 rounded"></div>
          <div className="flex items-center space-x-3">
            <div className="h-8 w-28 bg-slate-100 rounded-full"></div>
            <div className="w-9 h-9 bg-slate-200 rounded-full"></div>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-6xl w-full mx-auto space-y-6">
          <div className="h-32 bg-slate-200/70 rounded-3xl"></div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-24 bg-white rounded-2xl border border-slate-200 p-4"></div>
            ))}
          </div>
          <div className="h-64 bg-white rounded-2xl border border-slate-200"></div>
        </main>
      </div>
    </div>
  );
}
