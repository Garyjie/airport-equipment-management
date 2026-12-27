'use client'

import { useSyncExternalStore } from 'react'

let mobileNavOpen = false
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((listener) => listener())
}

export function setMobileNavOpen(open: boolean) {
  if (mobileNavOpen === open) return
  mobileNavOpen = open
  emit()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useMobileNavOpen() {
  return useSyncExternalStore(
    subscribe,
    () => mobileNavOpen,
    () => false
  )
}
