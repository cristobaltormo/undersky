import { UserError } from "./errors.js";

export interface Device {
  width: number;
  height: number;
  scale: number;
}

export type Variant = "lock" | "home";
export const VARIANTS: readonly Variant[] = ["lock", "home"];

export type Picture = Variant | `${Variant}-offline`;
export const PICTURES: readonly Picture[] = ["lock", "home", "lock-offline", "home-offline"];

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const size = (width: number, height: number, scale = 3): Device => ({ width, height, scale });

export const DEVICES: Readonly<Record<string, Device>> = {
  "iphone-18-pro-max": size(440, 956),
  "iphone-18-pro": size(402, 874),
  "iphone-17-pro-max": size(440, 956),
  "iphone-17-pro": size(402, 874),
  "iphone-17": size(402, 874),
  "iphone-air": size(420, 912),
  "iphone-16-pro-max": size(440, 956),
  "iphone-16-pro": size(402, 874),
  "iphone-16-plus": size(430, 932),
  "iphone-16": size(393, 852),
  "iphone-16e": size(390, 844),
  "iphone-15-pro-max": size(430, 932),
  "iphone-15-pro": size(393, 852),
  "iphone-15-plus": size(430, 932),
  "iphone-15": size(393, 852),
  "iphone-14-pro-max": size(430, 932),
  "iphone-14-pro": size(393, 852),
  "iphone-14-plus": size(428, 926),
  "iphone-14": size(390, 844),
  "iphone-13-pro-max": size(428, 926),
  "iphone-13-pro": size(390, 844),
  "iphone-13-mini": size(375, 812),
  "iphone-13": size(390, 844),
  "iphone-12-pro-max": size(428, 926),
  "iphone-12-pro": size(390, 844),
  "iphone-12-mini": size(375, 812),
  "iphone-12": size(390, 844),
  "iphone-11": size(414, 896, 2),
  "iphone-se": size(375, 667, 2),
};

export function parseDevice(value: unknown): Device {
  if (typeof value === "string") {
    const device = Object.hasOwn(DEVICES, value) ? DEVICES[value] : undefined;
    if (!device) throw new UserError(`unknown device "${value}"; run "undersky devices" or give width, height and scale`);
    return device;
  }
  const { width, height, scale } = (value ?? {}) as Record<string, unknown>;
  const whole = (n: unknown, low: number, high: number): n is number => Number.isInteger(n) && (n as number) >= low && (n as number) <= high;
  if (!whole(width, 200, 2000) || !whole(height, 200, 3000) || !whole(scale, 1, 4)) {
    throw new UserError("device needs whole numbers: width 200-2000, height 200-3000 and scale 1-4, in points");
  }
  return { width, height, scale };
}

export function safeInsets(device: Device, variant: Variant): Insets {
  if (variant === "home") return { top: 60, right: 24, bottom: 110, left: 24 };
  return { top: Math.round(device.height * 0.36), right: 24, bottom: 118, left: 24 };
}
