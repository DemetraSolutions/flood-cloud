// Fills the heap until the limits of the worker stop it.
const hold: number[][] = [];
for (;;) {
  hold.push(new Array<number>(1_000_000).fill(1));
}
