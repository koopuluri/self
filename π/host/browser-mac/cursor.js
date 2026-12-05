// JavaScript for Automation, run in the browser Mac's logged-in GUI session.
ObjC.import('CoreGraphics');
function run(argv) {
  const x = Number(argv[0]), y = Number(argv[1]);
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw Error('Invalid cursor position.');
  const start = $.CGEventGetLocation($.CGEventCreate(null));
  for (let step = 1; step <= 12; step++) {
    const t = step / 12;
    const p = $.CGPointMake(start.x + (x - start.x) * t, start.y + (y - start.y) * t);
    if ($.CGWarpMouseCursorPosition(p) !== 0) throw Error('Could not move the browser Mac cursor.');
    delay(0.012);
  }
}
