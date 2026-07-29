export interface MacroConfig {
  search_text: string;
  click_x: number;
  click_y: number;
  cooldown_ms: number;
}

export interface Coordinate {
  x: number;
  y: number;
}

// Payloads que emite Rust vía `app.emit`
export type CoordinatePickedPayload = [number, number];
export type HotkeyPickedPayload = string;
export type MousePositionPayload = [number, number];

export type PickMode = "idle" | "key" | "mouse";
