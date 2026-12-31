import { replaceEqualDeep } from "@tanstack/react-query";
import { useLayoutEffect, useRef } from "react";

/**
 * Returns the object of the last render for each part of `value` that is still equal, as React
 * Query does for its answers. What is built again on a render then only counts as new where it is.
 */
export function useSharedValue<T>(value: T): T {
  const last = useRef(value);
  const shared = replaceEqualDeep(last.current, value);
  useLayoutEffect(() => {
    last.current = shared;
  }, [shared]);
  return shared;
}
