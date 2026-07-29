import { useState, useEffect, useCallback, useRef, JSX } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen, UnlistenFn } from "@tauri-apps/api/event";
import type {
  MacroConfig,
  CoordinatePickedPayload,
  HotkeyPickedPayload,
  MousePositionPayload,
} from "./types";

interface MacroFormState {
  searchText: string;
  x: number;
  y: number;
  cooldown: number;
}

export default function App(): JSX.Element {
  const [searchText, setSearchText] = useState<string>("");
  const [x, setX] = useState<number>(0);
  const [y, setY] = useState<number>(0);
  const [cooldown, setCooldown] = useState<number>(1000);
  const [hotkey, setHotkey] = useState<string | null>(null);
  const [running, setRunning] = useState<boolean>(false);
  const [ticks, setTicks] = useState<number>(0);

  const [pickingKey, setPickingKey] = useState<boolean>(false);
  const [pickingMouse, setPickingMouse] = useState<boolean>(false);
  const [livePos, setLivePos] = useState<{ x: number; y: number }>({
    x: 0,
    y: 0,
  });

  const runningRef = useRef<boolean>(false);
  const configRef = useRef<MacroFormState>({ searchText, x, y, cooldown });
  configRef.current = { searchText, x, y, cooldown };

  const toggleMacro = useCallback(async (): Promise<void> => {
    if (!runningRef.current) {
      runningRef.current = true;
      setRunning(true);
      const c = configRef.current;
      const config: MacroConfig = {
        search_text: c.searchText,
        click_x: c.x,
        click_y: c.y,
        cooldown_ms: c.cooldown,
      };
      await invoke<void>("start_macro", { config });
    } else {
      runningRef.current = false;
      setRunning(false);
      await invoke<void>("stop_macro");
    }
  }, []);

  useEffect(() => {
    const unlisteners: Promise<UnlistenFn>[] = [
      listen<void>("hotkey-pressed", () => {
        void toggleMacro();
      }),
      listen<void>("macro-tick", () => {
        setTicks((t) => t + 1);
      }),
      listen<void>("macro-stopped", () => {
        runningRef.current = false;
        setRunning(false);
      }),
      listen<HotkeyPickedPayload>("hotkey-picked", (e) => {
        setHotkey(e.payload);
        setPickingKey(false);
      }),
      listen<CoordinatePickedPayload>("coordinate-picked", (e) => {
        const [px, py] = e.payload;
        setX(px);
        setY(py);
        setPickingMouse(false);
      }),
      listen<MousePositionPayload>("mouse-position", (e) => {
        const [px, py] = e.payload;
        setLivePos({ x: px, y: py });
      }),
    ];

    return () => {
      unlisteners.forEach((u) => {
        void u.then((f) => f());
      });
    };
  }, [toggleMacro]);

  const startKeyPicker = async (): Promise<void> => {
    setPickingKey(true);
    await invoke<void>("start_key_picker");
  };

  const startMousePicker = async (): Promise<void> => {
    setPickingMouse(true);
    await invoke<void>("start_mouse_picker");
  };

  const cancelPicker = async (): Promise<void> => {
    setPickingKey(false);
    setPickingMouse(false);
    await invoke<void>("cancel_picker");
  };

  return (
    <div className="min-h-screen bg-slate-900 text-slate-100 flex items-center justify-center p-6">
      <div className="w-full max-w-md bg-slate-800 rounded-2xl p-6 shadow-xl space-y-4 relative">
        <h1 className="text-xl font-bold">Macro Runner</h1>

        <div>
          <label className="text-sm text-slate-400">
            Texto a buscar (Ctrl+F)
          </label>
          <input
            className="w-full mt-1 px-3 py-2 rounded-lg bg-slate-700 outline-none"
            value={searchText}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
              setSearchText(e.target.value)
            }
          />
        </div>

        <div>
          <label className="text-sm text-slate-400">Coordenada de click</label>
          <div className="flex items-center gap-3 mt-1">
            <span className="px-3 py-2 rounded-lg bg-slate-700 flex-1 text-sm">
              x: {x}, y: {y}
            </span>
            <button
              onClick={() => void startMousePicker()}
              className="px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm whitespace-nowrap"
            >
              Elegir en pantalla
            </button>
          </div>
        </div>

        <div>
          <label className="text-sm text-slate-400">
            Cooldown entre ciclos (ms)
          </label>
          <input
            type="number"
            className="w-full mt-1 px-3 py-2 rounded-lg bg-slate-700 outline-none"
            value={cooldown}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
              setCooldown(Number(e.target.value))
            }
          />
        </div>

        <div>
          <label className="text-sm text-slate-400">Tecla de start/stop</label>
          <div className="flex items-center gap-3 mt-1">
            <span className="px-3 py-2 rounded-lg bg-slate-700 flex-1 text-sm">
              {hotkey ?? "Sin asignar"}
            </span>
            <button
              onClick={() => void startKeyPicker()}
              className="px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm whitespace-nowrap"
            >
              Cambiar
            </button>
          </div>
        </div>

        <button
          onClick={() => void toggleMacro()}
          disabled={!hotkey}
          className={`w-full py-3 rounded-lg font-semibold transition disabled:opacity-40 ${
            running
              ? "bg-red-600 hover:bg-red-500"
              : "bg-emerald-600 hover:bg-emerald-500"
          }`}
        >
          {running ? "Detener" : "Iniciar"}
        </button>

        <p className="text-sm text-slate-400 text-center">
          Ciclos ejecutados: {ticks} {running && "· corriendo…"}
        </p>

        {(pickingKey || pickingMouse) && (
          <div className="absolute inset-0 bg-slate-900/95 rounded-2xl flex flex-col items-center justify-center gap-4">
            <p className="text-lg font-medium">
              {pickingKey
                ? "Presioná una tecla…"
                : "Movete y hacé click en el punto deseado…"}
            </p>
            {pickingMouse && (
              <p className="text-sm text-slate-400">
                Posición actual: {livePos.x}, {livePos.y}
              </p>
            )}
            <button
              onClick={() => void cancelPicker()}
              className="px-4 py-2 rounded-lg bg-slate-700 hover:bg-slate-600 text-sm"
            >
              Cancelar
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
