// Rigid local frames: o is the origin and x/y/z are the world-space basis.
// Model units are metres, +Z forward. Keep the pose independent of frame rate.
const { sin, cos, sqrt, hypot, atan2 } = Math;
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = a => scale(a, 1 / hypot(...a));
const mix = (a, b, t) => a + (b - a) * t;
const blend = (a, b, t) => a.map((v, i) => mix(v, b[i], t));
function ease(start, end, value) {
  const t = Math.max(0, Math.min(1, (value - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

function at(f, x, y, z) {
  return [
    f.o[0] + x * f.x[0] + y * f.y[0] + z * f.z[0],
    f.o[1] + x * f.x[1] + y * f.y[1] + z * f.z[1],
    f.o[2] + x * f.x[2] + y * f.y[2] + z * f.z[2],
  ];
}

function frame(f, origin, pitch = 0, yaw = 0, roll = 0) {
  const x = add(scale(f.x, cos(yaw)), scale(f.z, -sin(yaw)));
  const z = add(scale(f.z, cos(yaw)), scale(f.x, sin(yaw)));
  const up = add(scale(f.y, cos(pitch)), scale(z, sin(pitch)));
  return {
    o: origin,
    x: add(scale(x, cos(roll)), scale(up, sin(roll))),
    y: sub(scale(up, cos(roll)), scale(x, sin(roll))),
    z: sub(scale(z, cos(pitch)), scale(f.y, sin(pitch))),
  };
}

// Point +Y along a limb. Project the lateral axis onto its cross section.
function bone(root, bottom, top) {
  const delta = sub(top, bottom);
  const y = unit(delta);
  const z = unit(cross(root.x, y));
  return { o: bottom, x: cross(y, z), y, z, length: hypot(...delta) };
}

// Two-link IK keeps shoes planted and both palms locked to the moving weapon.
function joint(a, b, bend, upper, lower) {
  const d = sub(b, a);
  const length = hypot(...d);
  const axis = scale(d, 1 / length);
  const along = (length * length + upper * upper - lower * lower) / (2 * length);
  const out = unit(sub(bend, scale(axis, dot(bend, axis))));
  return add(add(a, scale(axis, along)), scale(out, sqrt(Math.max(0, upper * upper - along * along))));
}

function box(mesh, f, x, y, z, w, h, d, color, material = 0) {
  // Extract the mesh API's X-then-Y-then-Z angles once per shared frame.
  if (!f.angles) {
    const c = hypot(f.x[0], f.x[1]);
    f.angles = c < 1e-7
      ? [atan2(-f.z[1], f.y[1]), atan2(-f.x[2], c), 0]
      : [atan2(f.y[2], f.z[2]), atan2(-f.x[2], c), atan2(f.x[1], f.x[0])];
  }
  mesh.box(...at(f, x, y, z), w, h, d, color, material, ...f.angles);
}

// Eight-sided cross sections, bottom to top: [height, half-width, half-depth,
// forward offset]. A wider flat front gives the plate carrier its squared cut.
function loft(mesh, f, rings, color, material = 7, flat = .43) {
  let prev;
  for (const [y, w, d, z = 0] of rings) {
    const a = w * flat, b = d * flat;
    const row = [
      at(f, a, y, z + d), at(f, -a, y, z + d), at(f, -w, y, z + b), at(f, -w, y, z - b),
      at(f, -a, y, z - d), at(f, a, y, z - d), at(f, w, y, z - b), at(f, w, y, z + b),
    ];
    if (!prev) {
      for (let i = 1; i < 7; i++) mesh.tri(row[0], row[i], row[i + 1], color, material);
    } else {
      for (let i = 0; i < 8; i++) {
        const j = (i + 1) % 8;
        mesh.tri(prev[i], row[i], prev[j], color, material);
        mesh.tri(prev[j], row[i], row[j], color, material);
      }
    }
    prev = row;
  }
  for (let i = 1; i < 7; i++) mesh.tri(prev[0], prev[i + 1], prev[i], color, material);
}

const cloth = 0x363c39, shadow = 0x292f2d, seams = 0x464b43;
const rubber = 0x171a1b, shell = 0x303535, steel = 0x42484a, gunmetal = 0x222729;
const coyote = 0x79694e, edging = 0x948162, webbing = 0x5c523f, pack = 0x675b46;
const tape = 0xd94b21;

function legs(mesh, root, body, stride, lift, fall, settle) {
  for (const s of [-1, 1]) {
    const hip = at(body, s * .096, .86, 0);
    const raised = Math.max(0, s * lift);
    // The toe of the sole becomes the contact point as the ankle rolls over.
    const tilt = settle * 1.45;
    const ankle = at(root, s * (.155 + .051 * settle), .087 * cos(tilt) + .172 * sin(tilt) + .096 * raised,
      mix(s * stride, -.416 + s * .046, fall));
    const bend = add(root.z, scale(root.x, .19 * s));
    const knee = blend(joint(hip, ankle, bend, .415, .413),
      at(root, s * .184, .117, .003 + s * .031), settle);
    knee[1] = Math.max(knee[1], root.o[1] + mix(.136, .117, settle));
    const thigh = bone(root, knee, hip);
    const calf = bone(root, ankle, knee);
    const boot = frame(root, ankle, raised * .22 + tilt, .13 * s);

    loft(mesh, boot, [[-.087, .059, .131, .04], [-.057, .063, .135, .04]], rubber, 0, .68);
    loft(mesh, boot, [[-.06, .062, .132, .04], [.001, .059, .12, .034],
      [.041, .055, .075, -.003], [.105, .057, .065, -.006]], shadow, 7, .58);
    box(mesh, boot, 0, .053, .056, .072, .078, .019, rubber, 7);
    box(mesh, boot, 0, .07, .064, .079, .013, .009, seams, 7);

    const l = calf.length;
    loft(mesh, calf, [[.077, .058, .061], [.116, .073, .069], [.146, .064, .068],
      [l * .69, .078, .084, -.014], [l, .071, .075]], cloth);
    const k = thigh.length;
    loft(mesh, thigh, [[-.052, .064, .071], [.052, .079, .083], [.088, .074, .081],
      [k * .74, .099, .108], [k + .055, .092, .105]], cloth);
    const pad = bone(root, knee, add(knee, add(calf.y, thigh.y)));
    loft(mesh, pad, [[-.091, .055, .034, .059], [.007, .074, .047, .063],
      [.079, .061, .036, .061]], shadow, 7, .59);
    box(mesh, pad, 0, 0, .105, .095, .093, .018, shell);
    // Cargo pocket on the left, strapped thigh rig on the right.
    box(mesh, thigh, s * .091, .218, -.003, .045, .155, .126, s > 0 ? shadow : rubber, 7);
    box(mesh, thigh, s * .11, .268, -.003, .021, .048, .136, s > 0 ? seams : shell, 7);
    if (s < 0) loft(mesh, thigh, [[.16, .091, .098], [.192, .094, .101]], rubber);
  }
}

function carrier(mesh, f) {
  loft(mesh, f, [[.809, .147, .095], [.935, .162, .112], [1.065, .144, .098],
    [1.334, .194, .122], [1.41, .201, .098], [1.465, .084, .076]], shadow);
  loft(mesh, f, [[.932, .172, .122], [.994, .168, .119]], rubber, 7, .63);
  box(mesh, f, 0, .963, .125, .082, .048, .016, shell, 6);
  box(mesh, f, -.114, .956, -.121, .117, .113, .067, pack, 7);
  box(mesh, f, .142, .955, .083, .072, .095, .063, webbing, 7);

  loft(mesh, f, [[1.015, .155, .126], [1.094, .171, .134], [1.29, .182, .139],
    [1.36, .151, .132], [1.411, .102, .103]], coyote, 7, .71);
  for (const s of [-1, 1]) {
    const strap = frame(f, at(f, s * .122, 1.372, 0), 0, 0, -s * .17);
    box(mesh, strap, 0, .057, 0, .071, .047, .195, pack, 7);
    box(mesh, strap, 0, 0, .108, .067, .129, .037, webbing, 7);
    box(mesh, strap, 0, -.034, .129, .055, .034, .013, shell);
    box(mesh, strap, 0, .012, -.107, .064, .121, .036, webbing, 7);
    for (const y of [1.116, 1.186, 1.256])
      box(mesh, f, s * .176, y, 0, .021, .028, .177, webbing, 7);
  }
  // Staggered magazine shingles with contrasting flaps and narrow pull tabs.
  for (const i of [-1, 0, 1]) {
    const pouch = frame(f, at(f, i * .091, 1.11 + i * .008, .151 - Math.abs(i) * .007), 0, i * .12);
    box(mesh, pouch, 0, .058, 0, .068, .093, .044, gunmetal, 6);
    box(mesh, pouch, 0, -.009, .008, .084, .141, .067, pack, 7);
    box(mesh, pouch, 0, .042, .041, .083, .044, .016, coyote, 7);
    box(mesh, pouch, 0, .018, .05, .022, .044, .008, edging, 7);
  }
  box(mesh, f, 0, 1.26, .142, .224, .029, .015, webbing, 7);
  box(mesh, f, 0, 1.317, .14, .138, .046, .009, pack, 7);
  box(mesh, f, .031, 1.317, .146, .051, .012, .005, edging, 7);
  const back = frame(f, at(f, 0, 1.195, -.148));
  loft(mesh, back, [[-.164, .112, .047], [-.115, .132, .075],
    [.119, .129, .07], [.173, .092, .045]], pack, 7, .74);
  box(mesh, back, 0, -.059, -.076, .2, .137, .048, webbing, 7);
  for (const s of [-1, 1]) box(mesh, back, s * .069, .01, -.091, .025, .279, .019, coyote, 7);
  box(mesh, f, .17, 1.224, -.106, .063, .174, .065, shell);
  mesh.tube(at(f, .18, 1.3, -.114), at(f, .205, 1.564, -.162), .007, .004, rubber, 0, 5);
}

function helmet(mesh, f) {
  // Balaclava, forward-projecting respirator and segmented wraparound goggles.
  loft(mesh, f, [[-.135, .051, .062, .029], [-.095, .076, .084, .019],
    [-.013, .089, .108], [.068, .087, .094]], shadow);
  loft(mesh, f, [[-.127, .046, .035, .074], [-.081, .074, .049, .084],
    [-.038, .066, .046, .085], [-.014, .025, .024, .106]], rubber, 7);
  for (const s of [-1, 1]) {
    const lens = frame(f, at(f, s * .044, .002, .104), -.07, s * .31, s * .064);
    box(mesh, lens, 0, 0, .001, .093, .061, .034, rubber);
    box(mesh, lens, 0, .001, .019, .079, .042, .008, 0x263638, 6);
    box(mesh, lens, 0, .015, .024, .069, .006, .003, 0x627576, 6);
    box(mesh, f, s * .091, .002, .035, .016, .036, .125, rubber, 7);
    mesh.tube(at(f, s * .041, -.071, .109), at(f, s * .054, -.074, .127),
      .029, .025, shell, 0, 8);
    mesh.tube(at(f, s * .054, -.074, .127), at(f, s * .058, -.075, .132),
      .018, .017, gunmetal, 6, 8);
  }
  // Composite high-cut shell, rubber rim, front shroud and ear protection.
  loft(mesh, f, [[.033, .121, .151, .002], [.092, .119, .14],
    [.138, .096, .113, -.009], [.163, .052, .064, -.009], [.168, .024, .034]], seams, 0);
  loft(mesh, f, [[.029, .124, .154, .002], [.046, .124, .152, .002]], gunmetal, 0);
  box(mesh, f, 0, .074, .147, .066, .068, .017, shell);
  box(mesh, f, 0, .078, .159, .045, .034, .012, rubber, 6);
  box(mesh, f, 0, .044, -.137, .119, .075, .026, shadow, 7);
  for (const s of [-1, 1]) {
    box(mesh, f, s * .119, .059, -.004, .022, .036, .142, gunmetal);
    box(mesh, f, s * .112, .019, -.016, .018, .071, .021, steel, 6);
    mesh.tube(at(f, s * .078, -.023, -.014), at(f, s * .126, -.023, -.014),
      .059, .048, rubber, 0, 9);
    mesh.tube(at(f, s * .124, -.023, -.014), at(f, s * .137, -.023, -.014),
      .044, .033, shell, 0, 9);
  }
}

function arm(mesh, root, shoulder, palm, s, settle) {
  const bend = add(scale(root.x, s * (.51 + settle)), [0, -1 + settle, 0]);
  const elbow = blend(joint(shoulder, palm, bend, .306, .31),
    at(root, s < 0 ? -.423 : .482, .089, s < 0 ? .668 : .949), settle);
  const sleeve = bone(root, elbow, shoulder);
  const forearm = bone(root, palm, elbow);
  const l = sleeve.length, k = forearm.length;
  loft(mesh, sleeve, [[-.05, .056, .056], [.025, .072, .066], [l * .47, .08, .077],
    [l * .81, .091, .085], [l + .028, .084, .079], [l + .068, .052, .051]], cloth);
  loft(mesh, sleeve, [[l * .49, .084, .081], [l * .65, .089, .085]], tape);
  box(mesh, sleeve, s * .084, l * .84, -.003, .017, .083, .091, shadow, 7);
  loft(mesh, forearm, [[.048, .044, .042], [.12, .054, .052],
    [k * .68, .071, .069], [k - .014, .064, .062], [k + .033, .044, .047]], cloth);
  loft(mesh, forearm, [[.069, .052, .051], [.099, .057, .055]], rubber);
  box(mesh, forearm, s * .056, k - .022, -.017, .026, .102, .09, shell);
}

function glove(mesh, f, s) {
  loft(mesh, f, [[-.059, .039, .035], [-.028, .05, .046],
    [.03, .048, .047], [.05, .036, .033]], shadow, 7, .59);
  box(mesh, f, s * .043, 0, 0, .022, .064, .07, rubber);
  box(mesh, f, -s * .039, .023, -.018, .027, .032, .081, seams, 7);
  for (let i = -1; i <= 1; i++) box(mesh, f, 0, i * .023 - .009, .042, .069, .018, .017, shadow, 7);
}

function rifle(mesh, f, flash) {
  // Butt is the pivot. Receiver, top rail, optic, box magazine and handguard.
  box(mesh, f, 0, -.008, .015, .051, .121, .029, rubber);
  box(mesh, f, 0, .008, .073, .048, .063, .116, shell);
  box(mesh, f, 0, .018, .157, .035, .036, .11, gunmetal, 6);
  box(mesh, f, 0, 0, .271, .061, .087, .189, gunmetal, 6);
  box(mesh, f, 0, .017, .458, .056, .067, .209, shell, 6);
  box(mesh, f, 0, .052, .372, .038, .015, .376, rubber, 6);
  box(mesh, f, -.031, .017, .278, .009, .022, .07, steel, 6);
  box(mesh, f, .033, -.016, .214, .014, .013, .026, steel, 6);
  const grip = frame(f, at(f, 0, -.089, .223), .29);
  box(mesh, grip, 0, 0, 0, .036, .118, .05, rubber);
  const mag = frame(f, at(f, 0, -.099, .323), -.13);
  box(mesh, mag, 0, 0, 0, .043, .146, .074, gunmetal, 6);
  box(mesh, mag, 0, -.074, 0, .048, .014, .08, rubber);
  for (const s of [-1, 1]) {
    box(mesh, mag, s * .022, -.009, 0, .004, .099, .038, shell, 6);
    for (let i = 0; i < 4; i++)
      box(mesh, f, s * .028, .032, .385 + i * .048, .005, .012, .032, rubber);
  }
  box(mesh, f, 0, .067, .278, .055, .029, .07, gunmetal, 6);
  mesh.tube(at(f, 0, .096, .235), at(f, 0, .096, .321), .032, .032, rubber, 0, 10);
  mesh.tube(at(f, 0, .096, .321), at(f, 0, .096, .324), .025, .025, 0x533630, 6, 10);
  box(mesh, f, 0, .066, .535, .013, .035, .019, rubber, 6);
  mesh.tube(at(f, 0, .012, .556), at(f, 0, .012, .664), .015, .013, steel, 6, 8);
  mesh.tube(at(f, 0, .012, .654), at(f, 0, .012, .727), .023, .022, gunmetal, 6, 10);
  mesh.tube(at(f, 0, .012, .727), at(f, 0, .012, .73), .015, .015, 0x0c0e0e, 0, 8);
  if (flash > 0) {
    const tip = at(f, 0, .012, .73);
    mesh.tube(tip, at(f, 0, .012, .73 + .175 * flash), .052 * flash, .001, 0xffad42, 8, 6);
    mesh.tube(tip, at(f, 0, .012, .73 + .19 * flash), .027 * flash, .002, 0xfff4c9, 8, 6);
  }
}

export function guard(mesh, actor) {
  const { x, y, z, yaw, walk, moving, hit, death, flash, time } = actor;
  const root = { o: [x, y, z], x: [cos(yaw), 0, -sin(yaw)], y: [0, 1, 0], z: [sin(yaw), 0, cos(yaw)] };
  const fall = ease(.12, .93, death), settle = ease(.52, 1, death);
  const stagger = sin(Math.PI * ease(0, .41, death));
  const flinch = hit * (1 - fall) + stagger * .61;
  const gait = moving ? 1 - ease(0, .35, death) : 0;
  const sway = sin(walk) * gait, lift = cos(walk) * gait;
  const breath = sin(time * 2.7) * (1 - fall);
  const hips = at(root, -.027 * sway, mix(.86 - .032 * sway * sway - .053 * stagger, .175, fall), .415 * fall);
  const pitch = 1.45 * fall - .176 * flinch + .023 * gait;
  const body = frame(root, hips, pitch, -.045 * sway, .026 * sway + .118 * flinch);
  body.o = at(body, 0, -.86, 0);
  legs(mesh, root, body, mix(.094, .245 * sin(walk), gait), lift, fall, settle);
  carrier(mesh, body);

  const head = frame(body, at(body, -.047 * (1 - fall), 1.62 + .003 * breath, .074 + .05 * fall),
    -.072 * flinch + .009 * breath, .18 * flinch + 1.37 * settle, .104 * (1 - fall));
  mesh.tube(at(body, 0, 1.393, .026), at(head, 0, -.069, -.018), .085, .071, shadow, 7, 9);
  helmet(mesh, head);

  // The stock slips off the shoulder as the guard pitches forward. Roll the
  // rifle flat beside the body and release the support hand to brace the fall.
  const drop = ease(.23, .91, death);
  const butt = blend(at(body, -.117, 1.471 + .004 * breath, .066 - .021 * flash),
    at(root, -.496, .057, .636), drop);
  butt[1] += .29 * drop * (1 - drop);
  const gun = frame(body, butt, -.012 - .059 * flash + .26 * flinch - pitch * drop,
    .059 - .298 * drop + .041 * sway, -1.571 * drop);
  rifle(mesh, gun, flash);
  for (const s of [-1, 1]) {
    const shoulder = at(body, s * .204, 1.386, s > 0 ? .084 : .003);
    const grip = s < 0 ? at(gun, 0, -.077, .23) : at(gun, .011, -.021, .485);
    const palm = s < 0 ? grip : blend(grip, at(root, .401, .069, 1.213), ease(.19, .87, death));
    arm(mesh, root, shoulder, palm, s, settle);
    glove(mesh, s < 0 ? frame(gun, palm, .24) : frame(gun, palm, 0, .3 + .96 * drop, .47 + drop), s);
  }
}
