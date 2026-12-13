// Q10 world positions. Reject outside the radius before scaling the offset.
// GrainEye resolves the front particle in a column. Its range covers all members.
export const contactWGSL = /* wgsl */ `
fn contactAt(cell: vec2i, ws: vec3i) -> i32 {
  if (any(cell < vec2i(0)) || any(cell >= vec2i(64, 48))) { return 0; }
  let id = eyeIds[u32(cell.y * 64 + cell.x)];
  if (id == 0u || id > arrayLength(&ranges)) { return 0; }
  let i = id - 1u;
  if (particles[i * 32u + 3u] != 1) { return 0; }
  let span = ranges[i];
  var shade = 0;
  for (var j = span.x; j < span.y; j++) {
    let q = contacts[j];
    let delta = ws.xz - q.xz;
    if (any(abs(delta) >= vec2i(q.w))) { continue; }
    let d = delta * 4096 / max(q.w, 1);
    let fall = max(0, 4096 - (dot(d, d) >> 12u));
    shade = max(shade, gain(gain(fall, fall), max(0, 4096 - abs(ws.y - q.y) * 16)));
  }
  return shade;
}
fn groundShade(ws: vec3i, occlusion: i32) -> i32 {
  let cell = (ws.xz >> vec2u(11u)) + vec2i(32, 24);
  let near = cell + vec2i(1);
  let contact = max(max(contactAt(cell, ws), contactAt(near, ws)),
                    max(contactAt(vec2i(cell.x, near.y), ws), contactAt(vec2i(near.x, cell.y), ws)));
  let shade = gain(occlusion, 311);
  return shade + gain(4096 - shade, gain(778, contact));
}
`;
