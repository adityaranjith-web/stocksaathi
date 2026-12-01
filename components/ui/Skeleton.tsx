import { SCREEN_HELP } from "@/lib/screen-help";

// What a screen shows the moment it is tapped, while its numbers are fetched (the loading.tsx files).
// The title is the real one, so the screen has visibly changed at once. The grey bars only fade in and out.
export default function Skeleton({ title, help, blocks = 3, tiles = false }: { title?: string; help?: keyof typeof SCREEN_HELP; blocks?: number; tiles?: boolean }) {
  return (
    <div data-skeleton="" className="space-y-4">
      <div className="px-1" role="status">
        {title ? <h1 className="text-2xl font-bold">{title}</h1> : <span className="bone h-7 w-2/3" />}
        {help ? <p className="text-sm text-ink-2">{SCREEN_HELP[help]}</p> : <span className="bone mt-2 h-4 w-1/2" />}
        <span className="sr-only">Loading…</span>
      </div>
      <div className={tiles ? "grid grid-cols-2 gap-3" : "space-y-4"} aria-hidden="true">
        {Array.from({ length: blocks }, (_, i) => (
          <div key={i} className={`glass space-y-3 p-4 ${tiles ? "min-h-[132px]" : "min-h-[112px]"}`}>
            <span className="bone h-5 w-3/5" />
            <span className="bone h-4 w-4/5" />
            {!tiles && <span className="bone h-4 w-2/5" />}
          </div>
        ))}
      </div>
    </div>
  );
}
