import * as ScreenOrientation from "expo-screen-orientation";
import { NativeModules, Platform } from "react-native";
import { Orientation } from "./protocol";
const locks: Record<Orientation, ScreenOrientation.OrientationLock> = {
  landscape: ScreenOrientation.OrientationLock.LANDSCAPE_LEFT,
  "landscape-inverted": ScreenOrientation.OrientationLock.LANDSCAPE_RIGHT,
  portrait: ScreenOrientation.OrientationLock.PORTRAIT_UP,
  "portrait-inverted": ScreenOrientation.OrientationLock.PORTRAIT_DOWN,
};
type NativeOrientation = {
  setPlayerOrientation?: (orientation: Orientation | "unspecified") => Promise<void>;
};
let applied: Orientation | null = null;
let pending: Promise<void> = Promise.resolve();

export function applyOrientation(value: Orientation) {
  if (applied === value) return pending;
  console.info("ORIENTATION_RECEIVED", { orientation: value, platform: Platform.OS });
  pending = pending.catch(() => undefined).then(async () => {
    if (applied === value) return;
    const native = NativeModules.PlayerSystem as NativeOrientation | undefined;
    if (Platform.OS === "android" && native?.setPlayerOrientation) {
      await native.setPlayerOrientation(value);
    } else {
      const lock = locks[value];
      if (!(await ScreenOrientation.supportsOrientationLockAsync(lock)))
        throw new Error(`Este dispositivo não permite a orientação ${value}.`);
      await ScreenOrientation.lockAsync(lock);
    }
    applied = value;
    console.info("ORIENTATION_APPLIED", { orientation: value, implementation: Platform.OS === "android" && native?.setPlayerOrientation ? "native" : "expo" });
  });
  return pending;
}

export function restoreInterfaceOrientation() {
  if (applied === null) return pending;
  pending = pending.catch(() => undefined).then(async () => {
    const native = NativeModules.PlayerSystem as NativeOrientation | undefined;
    if (Platform.OS === "android" && native?.setPlayerOrientation)
      await native.setPlayerOrientation("unspecified");
    else await ScreenOrientation.unlockAsync();
    applied = null;
  });
  return pending;
}
