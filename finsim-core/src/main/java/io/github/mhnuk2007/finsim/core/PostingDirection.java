package io.github.mhnuk2007.finsim.core;

/** Direction of an individual double-entry journal posting leg. */
public enum PostingDirection {
  DEBIT,
  CREDIT;

  public PostingDirection opposite() {
    return this == DEBIT ? CREDIT : DEBIT;
  }
}
