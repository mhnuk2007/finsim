package io.github.mhnuk2007.finsim.core;

/** Classification of an append-only journal entry. */
public enum JournalEntryType {
  STANDARD,
  OPENING,
  ADJUSTMENT,
  REVERSAL,
  HOLD_CAPTURE
}
