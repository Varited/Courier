import { useState } from 'react';

const SCREENS = ['Home', 'Connections', 'Inbox', 'Transfers', 'Settings'] as const;
type Screen = (typeof SCREENS)[number];

export default function App() {
  const [activeScreen, setActiveScreen] = useState<Screen>('Home');

  return (
    <div className="min-h-screen flex flex-col bg-slate-950 text-slate-100">
      <header className="flex items-center justify-between px-6 py-4 border-b border-slate-800">
        <div className="flex items-center gap-3">
          <div className="h-8 w-8 rounded-full bg-indigo-500 flex items-center justify-center font-bold text-sm">
            C
          </div>
          <span className="text-lg font-semibold tracking-tight">Courier</span>
        </div>

        <div
          data-testid="floating-pill"
          className="px-4 py-1.5 rounded-full bg-slate-900 border border-slate-700 text-xs text-slate-300 flex items-center gap-2"
        >
          <span className="h-2 w-2 rounded-full bg-emerald-400" />
          <span>Pill Ready — Drop a file</span>
        </div>
      </header>

      <div className="flex flex-1">
        <nav className="w-48 border-r border-slate-800 p-4 flex flex-col gap-1">
          {SCREENS.map((screen) => (
            <button
              key={screen}
              type="button"
              onClick={() => setActiveScreen(screen)}
              className={`text-left px-3 py-2 rounded-lg text-sm transition ${
                activeScreen === screen
                  ? 'bg-indigo-600 text-white font-medium'
                  : 'text-slate-400 hover:bg-slate-900 hover:text-slate-200'
              }`}
            >
              {screen}
            </button>
          ))}
        </nav>

        <main className="flex-1 p-6">
          <h1 className="text-xl font-semibold mb-2">{activeScreen}</h1>
          <p className="text-sm text-slate-400">
            Courier {activeScreen.toLowerCase()} view — ready for implementation.
          </p>
        </main>
      </div>
    </div>
  );
}
