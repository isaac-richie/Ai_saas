// Original vector cels. Coordinates are in a 540 × 960 portrait stage.
const ink = '#15152f',
  teal = '#106777',
  gold = '#ffce78',
  skin = '#ffdbbe';
const { sin } = Math;
const group = (tr, s) => `<g transform="${tr}">${s}</g>`;
const at = (x, y, s, k = 1, a = 0) => group(`translate(${x} ${y}) rotate(${a}) scale(${k})`, s);
const repeat = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('');
const rect = (x, y, w, h, c, r = 0) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${c}" rx="${r}"/>`;
const dot = (x, y, r, c, h = r) => `<ellipse cx="${x}" cy="${y}" rx="${r}" ry="${h}" fill="${c}"/>`;
const p = (d, c = 'none', l = ink, w = 2) =>
  `<path d="${d}" fill="${c}" stroke="${l}" stroke-width="${w}"/>`;
const line = (d, c, w = 2) => p(d, 'none', c, w);
const label = (s, x, y, size, c) =>
  `<text x="${x}" y="${y}" fill="${c}" font-family="Georgia,serif" font-weight="bold" font-size="${size}" text-anchor="middle">${s}</text>`;
const grad = (id, a, b) =>
  `<linearGradient id="${id}" x2="0" y2="1"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
const defs =
  '<defs>' +
  grad('night', '#10132f', '#606099') +
  grad('glass', '#263057', '#f69e81') +
  grad('coat', '#24929a', '#084659') +
  grad('wood', '#713a48', '#25182e') +
  grad('paper', '#fff3ce', '#edbe88') +
  '</defs>';
function rain(t) {
  return (
    '<g opacity=".34">' +
    repeat(90, (i) => {
      const x = ((i * 149) % 641) - 30,
        y = ((i * 223 + t * (370 + (i % 5) * 55)) % 1100) - 90;
      return line(`M${x} ${y}l-7 30`, '#a7eaff', i % 3 ? 1 : 2);
    }) +
    '</g>'
  );
}
function street(t) {
  return (
    rect(-800, -800, 2200, 2500, 'url(#night)') +
    repeat(14, (i) =>
      at(
        i * 64 - 133,
        150 + ((i * 149) % 320),
        rect(0, 0, 62, 900, i % 2 ? '#25274a' : '#34355a') +
          repeat(24, (j) =>
            rect(
              5 + (j % 3) * 19,
              13 + Math.floor(j / 3) * 25,
              12,
              15,
              (j * i + 3 * i + j) % 7 < 2 ? gold : '#454c71'
            )
          )
      )
    ) +
    repeat(18, (i) =>
      dot((i * 137) % 650, 490 + ((i * 239) % 180), 6 + (i % 8), i % 2 ? '#ef7977' : '#8ddcfb')
    ) +
    rain(t)
  );
}
function clock(t, reverse = false) {
  const a = (reverse ? -1 : 1) * 6 * Math.floor(t);
  return (
    dot(0, 0, 114, ink) +
    dot(0, 0, 106, gold) +
    dot(0, 0, 101, '#ffefcc') +
    repeat(60, (i) => at(0, 0, rect(-1.5, -98, 3, i % 5 ? 6 : 15, ink), 1, i * 6)) +
    label('XII', 0, -57, 22, ink) +
    label('VI', 0, 74, 22, ink) +
    label('III', 68, 7, 22, ink) +
    label('IX', -68, 7, 22, ink) +
    at(0, 0, p('M0 -53L5 0H-5Z', ink), 1, -4) +
    at(0, 0, line('M0 0V-78', ink, 4), 1, -9) +
    at(0, 0, line('M0 18V-88', '#bc3844', 2), 1, a) +
    dot(0, 0, 6, ink)
  );
}
function cafe(t) {
  return (
    street(t) +
    repeat(4, (i) => rect(i * 229 - 65, -50, 18, 1020, ink)) +
    rect(-100, 260, 800, 16, ink) +
    rect(-100, 630, 800, 30, ink) +
    at(430, 174, clock(t), 0.63) +
    line('M78 0V112', ink, 5) +
    dot(78, 143, 30, gold, 37) +
    p('M9 139L47 86H109L148 139Z', teal) +
    rect(-100, 730, 800, 600, 'url(#wood)')
  );
}
function eye(t, look) {
  const blink = Math.min(1, Math.abs(((t + 0.65) % 3.1) - 1.55) * 11);
  return (
    line('M-34 -39Q-13 -50 30 -36', ink, 5) +
    group(
      'scale(1 ' + (0.035 + 0.965 * blink) + ')',
      p('M-33 -6 Q-3 -27 29 -3Q16 21 -20 13Z', '#fff9ed') +
        at(
          look * 6,
          0,
          dot(0, 0, 15, ink, 17) +
            dot(0, 3, 12, '#33969c', 13) +
            dot(0, -2, 7, ink, 12) +
            dot(4, -8, 5, 'white') +
            dot(-6, 8, 2, '#adffdc')
        ) +
        p('M-38 -13L-29 -11Q0 -28 31 -3Q0 -19 -30 -4Z', ink) +
        line('M-31 -7l-9 -9', ink, 3)
    )
  );
}
function head(t, look = 0) {
  const h = sin(t * 4) * 5;
  return (
    p('M-118 85Q-155 -128 -50 -137Q139 -178 122 77L108 114L99 94L91 117L-108 107Z', ink) +
    p('M-92 -23Q-87 65 -53 82L-13 109Q0 117 13 109L61 75Q86 51 90 -38L0 -111Z', skin) +
    p('M-89 -19L-73 53L-42 83L-58 41L-62 -16L68 -20L80 34L89 -39Z', '#e69984', 'none') +
    at(-41, 5, eye(t, look)) +
    group('translate(41 5) scale(-1 1)', eye(t, -look)) +
    line('M0 32l-3 7l4 2', '#b75854', 1.6) +
    line('M-11 67Q0 ' + (63 + sin(t * 3) * 2) + ' 11 67', '#953f46', 2) +
    repeat(2, (i) =>
      at(
        i ? 54 : -54,
        38,
        repeat(4, (j) => line('M' + (j * 4 - 8) + ' 0l-3 5', '#ef9b8a', 1.5))
      )
    ) +
    p(
      `M-115 83 Q-145 -137 -18 -142Q152 -149 109 98L${87 + h} 113L80 -3L58 -65L62 -24L10 -31L-4 -84L-2 -28L-51 -29L-48 -62L-75 -13L${-78 + h} 102L-114 90Z`,
      ink
    ) +
    p(
      'M-121 -33Q-107 -138 2 -135Q-62 -127 -74 -58L-89 -43L-83 -71Z M12 -126Q88 -125 111 -49L90 -68L94 -48L62 -90Z',
      '#393959',
      'none'
    ) +
    line('M-118 61Q-140 -106 -38 -134', '#ffb478', 3) +
    line('M64 -120Q118 -89 117 49', '#58b8cf', 3) +
    at(
      91,
      -34,
      rect(-23, -4, 46, 8, gold, 4) + dot(15, 0, 7, '#b27032') + dot(15, 0, 4, '#ffedaa'),
      1,
      26
    )
  );
}
function maya(t, look = 0, run = 0) {
  const swing = sin(t * 12) * run;
  return (
    p('M-194 430L-163 172Q-160 137 -49 119H49Q163 133 164 178L200 430Z', 'url(#coat)', ink, 4) +
    p('M-37 73V131L0 184L41 132V69Z', '#dc8772') +
    p('M-94 121L-46 95L0 180L50 103L93 123L63 224L0 182L-72 217Z', teal) +
    p('M-90 129L-2 180L-64 200Z M88 129L3 181L58 202Z', '#409fa3', 'none') +
    line('M0 182L-14 430', ink, 3) +
    repeat(2, (i) => dot(12, 242 + 74 * i, 11, '#fff0cd') + dot(12, 242 + 74 * i, 4, '#ad906c')) +
    at(0, swing * 4, head(t, look), 1, swing * 4 + look * 5) +
    (run
      ? at(
          131,
          170,
          p('M-38 0Q0 -54 40 0L33 152H-30Z', teal) + dot(0, 155, 26, skin, 32),
          1,
          -19 + swing * 29
        )
      : '')
  );
}
function cup(t) {
  return (
    dot(0, 91, 148, '#341f33', 27) +
    dot(0, 80, 149, '#9b838a', 27) +
    dot(0, 76, 144, '#fff1d1', 24) +
    p('M80 -34C181 -60 153 46 85 46L85 26C146 12 134 -30 87 -15Z', '#faebc8') +
    p('M-103 -58Q-97 82 -6 80Q95 84 102 -58Z', '#e8c1ac') +
    p('M-102 -55Q-84 65 -5 64Q51 67 78 -52Z', '#fff2d2', 'none') +
    dot(0, -56, 103, '#fff8d8', 26) +
    dot(0, -54, 94, '#4b2733', 20) +
    line('M-80 -52Q-63 -71 54 -64', gold, 3) +
    repeat(3, (i) =>
      line(`M${i * 39 - 50} -65q${sin(t * 3 + i) * 48} -32 0 -58t0 -78`, '#ffffff66', 4)
    )
  );
}
const ease = (x) => {
  x = Math.min(1, Math.max(0, x));
  return x * x * (3 - 2 * x);
};
function note(open) {
  const height = 100 + open * 184;
  return (
    rect(-185, -height / 2 + 8, 370, height, '#472a3e') +
    rect(-185, -height / 2, 370, height, 'url(#paper)') +
    (open > 0.8
      ? label('PLATFORM', 0, -41, 47, ink) +
        label('SEVEN.', 0, 17, 51, ink) +
        label('MIDNIGHT.', 0, 90, 37, '#9e383b')
      : p(`M-185 ${-height / 2}L0 ${15 - open * 160}L185 ${-height / 2}`, '#ffeabe', '#b58465')) +
    at(
      0,
      14 - open * 120,
      dot(0, 0, 24, '#92243a') + dot(0, 0, 18, '#c43542') + label('7', 0, 9, 24, gold),
      1 - open
    )
  );
}
function hand() {
  return (
    p('M-104 92L-55 23Q-34 -14 4 -16Q27 -11 9 8L-18 26Q-6 64 -66 114Z', skin) +
    p('M-341 296L-79 55L-33 112L-287 352Z', teal)
  );
}
function station(t) {
  return (
    street(t) +
    p('M-80 670L620 614V1090H-80Z', '#42405c') +
    line('M-40 777L630 657', gold, 12) +
    repeat(6, (i) =>
      at(
        ((i * 224 + 6000 - t * 99) % 1344) - 330,
        0,
        rect(0, 0, 32, 678, ink) + line('M13 306L177 0', ink, 17)
      )
    ) +
    rect(0, 0, 540, 85, ink) +
    at(398, 171, rect(-62, -72, 124, 144, ink) + label('7', 0, 40, 120, gold))
  );
}
export function frame(i, long = false) {
  const t = i / 24;
  const [a, b, c, d, e, f] = long ? [5, 15, 25, 30, 40, 55] : [0, 3, 6, 9, 12, 15];
  let scene;
  if (t < a)
    scene =
      cafe(t) +
      at(270, 456, clock(t, true), 1.68 + t * 0.08) +
      line('M0 479L513 126M0 512L540 140', '#ffffff33', 18);
  else if (t < b) {
    const u = (t - a) / (b - a),
      lift = ease((u - 0.44) * 2.5);
    scene =
      cafe(t) +
      at(245, 423, maya(t, -0.5), 1.37 + 0.06 * u) +
      rect(-50, 710, 650, 340, 'url(#wood)') +
      at(251, 818, note(0), 0.9, -6) +
      at(
        240 + 156 * lift,
        744 - 180 * lift + 150 * ease((u - 0.84) * 6),
        cup(t) + at(137, -4, hand(), 0.94, -139),
        1
      );
  } else if (t < d) {
    const u = ease((t - b) / (c - b)),
      zoom = ease((t - c) / (d - c));
    scene =
      rect(0, 0, 540, 960, 'url(#wood)') +
      repeat(9, (j) => line('M0 ' + j * 120 + 'l540 -88', '#351f34', 4)) +
      at(70, 145, cup(t), 0.84) +
      at(
        270,
        525 - 55 * u,
        note(u) +
          at(-156, 40, hand()) +
          group('translate(' + (9 + 170 * u) + ' ' + (10 - 90 * u) + ') scale(-1 -1)', hand()),
        1 + zoom * 0.24,
        -6 + 6 * u
      );
  } else if (t < e) {
    const u = (t - d) / (e - d);
    scene =
      cafe(t) +
      at(240, 410, maya(t, -0.6 + 1.6 * ease((u - 0.25) * 5)), 2.32 - u * 0.65) +
      at(
        270,
        773 + 210 * u,
        rect(-185, -142, 370, 284, 'url(#paper)') +
          at(-156, 40, hand()) +
          line('M-185 0H185', '#c08a60', 1.5),
        1.23,
        4
      );
  } else if (t < f) {
    const u = t - e,
      step = sin(t * 12);
    scene =
      station(u) +
      at(
        205 + u * 6,
        321 + 14 * Math.abs(step),
        repeat(2, (j) =>
          at(
            j ? 47 : -47,
            382,
            rect(-32, 0, 64, 231, ink, 26) + dot(10, 221, 50, ink, 21),
            1,
            (j ? -1 : 1) * step * 30
          )
        ) +
          maya(t, 0.68, 1) +
          at(46, 310, note(1) + at(-152, 28, hand(), 1.12, 14), 0.35, step * 7),
        0.81 + 0.06 * sin(u)
      ) +
      rain(t);
  } else {
    const u = t - f;
    scene =
      station(15) +
      rect(0, 85, 330, 875, '#6bd9fa33') +
      group('translate(142 372) scale(-.98 .98)', maya(t, 0.6)) +
      line('M0 500L330 130M0 580L330 210', '#ffffff44', 16) +
      rect(326, 0, 20, 960, ink) +
      at(620 - 188 * ease(u / 3), 510, maya(t, -1), 1.24) +
      rain(t);
  }
  if (long) {
    // Motivated inserts and camera changes keep the longer cut from stretching the pilot.
    if (t >= 5 && t < 9) scene = at(-183, -249, scene, 1.64);
    if (t >= 15 && t < 19) scene = at(-202, -404, scene, 1.76);
    if (t >= 33 && t < 36) scene = at(270, 445, clock(t), 1.7) + rain(t);
    if (t >= 40 && t < 43) scene = at(-280, -730, scene, 2.05);
    if (t >= 46 && t < 49) scene = at(-212, -210, scene, 1.92);
    if (t >= 51 && t < 53) scene = at(-665, -20, scene, 2.36);
  }
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 540 960" width="540" height="960">${defs}${scene}</svg>`
  );
}
