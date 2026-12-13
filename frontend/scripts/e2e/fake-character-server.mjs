// A stand-in for the character server (backend/) for scripts/character-e2e.mjs: a few characters from the studio, and
// just the answers the Rust server's gateway and catalog imports read and the studio screens show (the admins' asset
// library, photo, body and parts screens, the members' wardrobe). Every /api/ request must carry the operator token,
// API key and gateway key the Rust server signs with; anything unsigned, or a path it does not know, is noted in
// `problems`. Nothing here costs money.
// `tokenless` stands for a studio without JWT_SECRET behind its container's nginx, as production runs today: requests
// come with the keys and no token, and each counts as the operator's (auth.py's loopback X-User-Id) unless the gateway
// marks it a member's wardrobe read (`x-studio-scope: member`, which it sends with a token and without one); a token,
// which such a studio cannot check, is refused.
// The models come from a figure gaesup-world ships, rewritten the way the character server delivers them: plain
// geometry and PNG maps, rigged, with idle, walk and run clips. The wardrobe has parts on that figure's bones, red hats
// on its head bone, the way the studio fits parts to a registered body. One failed its limb check, which operators see
// and members do not: as the character server does, a member's wardrobe read (the gateway marks it MEMBER) lists it
// and serves its file all the same. One is in the trash: nobody's listing has it, and a member is never served its
// file. One could not be fitted: only operators are told so.
// Usage: node scripts/e2e/fake-character-server.mjs [port] [tokenless]   (prints the settings the Rust server needs;
// forked, it talks to its parent instead)
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { prepareVendor } from '../prepare-grain.mjs';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { Logger, NodeIO, VertexLayout } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize, prune, textureCompress, unpartition } from '@gltf-transform/functions';
import { MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';

const FIGURE = fileURLToPath(new URL('../../../.data/gaesup-assets/gltf/trainer_red.glb', import.meta.url));
/** What the package's figures use and the character server's exports do not. */
const PACKAGE_ONLY = ['EXT_meshopt_compression', 'KHR_mesh_quantization', 'EXT_texture_webp'];
const ISSUER = 'mogaesup';
const AUDIENCE = 'mogaesup-client';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
/** A stable 24-hex id, the shape the character server gives jobs, versions and faces. */
const hex = (seed) => sha256(`e2e:${seed}`).slice(0, 24);

/**
 * The figure as the character server would deliver it, a re-sealed copy of it, one without its walk clip, and its
 * colour map, which stands in for a baked face map (material 0).
 */
async function models() {
  prepareVendor();
  await MeshoptDecoder.ready;
  // Each vertex attribute in a buffer view of its own, as Blender's exporter writes the studio's parts: the wardrobe
  // resizes and moves only parts laid out that way.
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
    .setVertexLayout(VertexLayout.SEPARATE);
  const document = await io.read(FIGURE);
  await document.transform(
    dequantize(),
    unpartition(),
    textureCompress({ encoder: sharp, targetFormat: 'png', resize: [256, 256] }),
  );
  for (const extension of document.getRoot().listExtensionsUsed()) {
    if (PACKAGE_ONLY.includes(extension.extensionName)) extension.dispose();
  }
  const write = async () => Buffer.from(await io.writeBinary(document));
  const first = await write();
  document.getRoot().getAsset().generator = 'e2e: sealed again';
  const second = await write();
  for (const clip of document.getRoot().listAnimations()) if (/walk/i.test(clip.getName())) clip.dispose();
  const face = Buffer.from(document.getRoot().listMaterials()[0].getBaseColorTexture().getImage());
  const noWalk = await write();
  return { first, second, noWalk, face, hat: await hatPart(document, write) };
}

/**
 * A wardrobe part for the figure: its skinned mesh swapped for a box over the top of the head, weighted to the head
 * bone, without clips, tagged with its slot like the studio's fitted parts. Its bones are the body's, at rest where the
 * body's stand, so the wardrobe (and the server that assembles looks) accepts it.
 */
async function hatPart(document, write) {
  const root = document.getRoot();
  for (const clip of root.listAnimations()) clip.dispose();
  const node = root.listNodes().find((candidate) => candidate.getMesh() && candidate.getSkin());
  const mesh = node.getMesh();
  const joints = node.getSkin().listJoints();
  const named = joints.findIndex((joint) => /head/i.test(joint.getName()));
  const head = named >= 0 ? named : joints.reduce((top, joint, at) => (joint.getWorldTranslation()[1] > joints[top].getWorldTranslation()[1] ? at : top), 0);
  const positions = mesh.listPrimitives()[0].getAttribute('POSITION');
  const [low, high] = [positions.getMin([]), positions.getMax([])];
  const height = high[1] - low[1];
  const [cx, cz] = [(low[0] + high[0]) / 2, (low[2] + high[2]) / 2];
  const [rx, rz] = [(high[0] - low[0]) * 0.22, (high[2] - low[2]) * 0.4];
  const [y0, y1] = [high[1] - height * 0.12, high[1] + height * 0.05];
  const corners = [];
  for (const y of [y0, y1]) for (const [x, z] of [[-rx, -rz], [rx, -rz], [rx, rz], [-rx, rz]]) corners.push(cx + x, y, cz + z);
  const faces = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
  const buffer = root.listBuffers()[0];
  const accessor = (type, array) => document.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const material = document.createMaterial('hat').setBaseColorFactor([0.93, 0.26, 0.22, 1]).setMetallicFactor(0).setRoughnessFactor(0.9);
  const box = document
    .createPrimitive()
    .setAttribute('POSITION', accessor('VEC3', new Float32Array(corners)))
    .setAttribute('JOINTS_0', accessor('VEC4', new Uint16Array(Array.from({ length: 8 }, () => [head, 0, 0, 0]).flat())))
    .setAttribute('WEIGHTS_0', accessor('VEC4', new Float32Array(Array.from({ length: 8 }, () => [1, 0, 0, 0]).flat())))
    .setIndices(accessor('SCALAR', new Uint16Array(faces)))
    .setMaterial(material);
  for (const primitive of mesh.listPrimitives()) primitive.dispose();
  mesh.addPrimitive(box);
  node.setExtras({ standard_slot: 'hat' });
  document.setLogger(new Logger(Logger.Verbosity.WARN));
  await document.transform(prune({ keepLeaves: true }));
  return write();
}

/** What the studio's model-stats answer counts, read from a GLB's JSON chunk. */
function stats(bytes) {
  const json = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString());
  const count = (accessor) => json.accessors?.[accessor]?.count ?? 0;
  const primitives = (json.meshes ?? []).flatMap((mesh) => mesh.primitives);
  return {
    triangles: primitives.reduce(
      (sum, primitive) => sum + Math.floor(count(primitive.indices ?? primitive.attributes.POSITION) / 3),
      0,
    ),
    vertices: primitives.reduce((sum, primitive) => sum + count(primitive.attributes.POSITION), 0),
    meshes: json.meshes?.length ?? 0,
    materials: json.materials?.length ?? 0,
    bones: Math.max(0, ...(json.skins ?? []).map((skin) => skin.joints.length)),
    texture_images: json.images?.length ?? 0,
    animations: json.animations?.length ?? 0,
    file_bytes: bytes.length,
    expected_sha256: sha256(bytes),
  };
}

/**
 * The first and last byte a Range header asks of `total` bytes, read as the character server reads it; null when it
 * cannot be served.
 */
function byteRange(range, total) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (!match || (!match[1] && !match[2]) || total <= 0) return null;
  if (!match[1]) {
    const count = Number(match[2]);
    return count > 0 ? [Math.max(0, total - count), total - 1] : null;
  }
  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
  return start > end || start >= total ? null : [start, end];
}

const picture = (color) =>
  sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"><circle cx="400" cy="400" r="300" fill="${color}"/></svg>`,
    ),
  )
    .png()
    .toBuffer();

/**
 * Starts the fake on `port` (0 for any free one); `tokenless` as in the header. `reseal(name)` seals that character's
 * job again as a new assembly version with its own face, as remaking it in the studio would.
 */
export async function startFakeCharacterServer({ port = 0, tokenless = false } = {}) {
  const { first, second, noWalk, face: faceMap, hat } = await models();
  const keys = {
    apiKey: randomBytes(18).toString('hex'),
    gatewayKey: randomBytes(18).toString('hex'),
    // Base64 of 48 bytes: the Rust server and auth.py both sign with the decoded bytes. None without a token.
    jwtSecret: tokenless ? null : randomBytes(48).toString('base64'),
  };
  const jwtKey = keys.jwtSecret && Buffer.from(keys.jwtSecret, 'base64');
  const problems = [];
  const created = (day) => `2026-09-${day}T09:00:00Z`;
  /** Each job's record and, per sealed version, its model, chosen face and front render. */
  const jobs = [
    {
      id: hex('hero'),
      character: `char-${hex('hero-character').slice(0, 12)}`,
      name: 'E2E 모개',
      created: created(21),
      stage: 'complete',
      current: hex('hero:v1'),
      versions: { [hex('hero:v1')]: { model: first, face: hex('hero:v1:smile'), front: await picture('#7cc4a4') } },
    },
    {
      id: hex('statue'),
      character: `char-${hex('statue-character').slice(0, 12)}`,
      name: 'E2E 걷지 않는 모개',
      created: created(20),
      stage: 'expressions',
      current: hex('statue:v1'),
      versions: { [hex('statue:v1')]: { model: noWalk, face: null, front: await picture('#b9a3e3') } },
    },
    // Still being assembled: listed in the studio, never offered for import.
    {
      id: hex('wip'),
      character: `char-${hex('wip-character').slice(0, 12)}`,
      name: 'E2E 조립 중',
      created: created(22),
      stage: 'assemble',
      current: null,
      versions: {},
    },
  ];
  const hero = jobs[0];
  const bodyVersion = hero.current;
  const body = hero.versions[bodyVersion].model;
  const byId = (id) => jobs.find((job) => job.id === id);
  const frontOf = (job) => (job.current ? job.versions[job.current].front : null);

  function record(job) {
    const busy = job.stage === 'assemble';
    const message = { complete: '조립 완료', expressions: '표정 준비 중', assemble: '파츠 조립 중' }[job.stage];
    const sealed = job.current && job.versions[job.current];
    const native = (name) => `/api/avatar-factory/jobs/${job.id}/native-parts/${job.current}/${name}`;
    return {
      id: job.id,
      character_id: job.character,
      character_name: job.name,
      source_sha256: sha256(job.id),
      created_at: job.created,
      updated_at: job.created,
      status: busy ? 'pipeline_running' : 'complete',
      input_kind: 'image',
      production_mode: 'character_parts',
      requested_slots: ['body'],
      assembly_version: job.current,
      assembly_origin: sealed ? 'generated_parts_fitted_to_meshy_body' : null,
      assembly_artifacts: sealed
        ? ['model.glb', 'body.glb'].map((name) => ({ name, url: native(name), sha256: sha256(sealed.model) }))
        : [],
      artifacts: [
        { name: 'body-front.png', url: `/api/avatar-factory/jobs/${job.id}/artifacts/body-front.png`, sha256: sha256(job.id) },
      ],
      parts: [
        { slot: 'body', image_status: 'succeeded', model_status: 'SUCCEEDED', assembly_status: sealed ? 'complete' : 'running' },
      ],
      character_flow: {
        status: busy ? 'running' : job.stage === 'complete' ? 'complete' : 'ready',
        stage: job.stage,
        message,
        busy,
      },
      progress: { stage: job.stage, message },
      next_actions: [],
    };
  }
  /** A sealed version's faces: the chosen one's map (material 0) and its model with the face baked in. */
  const faceFiles = (sealed) => ({ 'model.glb': sealed.model, 'face-0.png': faceMap });
  const expressions = (job, version) => {
    const sealed = job.versions[version];
    if (!sealed) return null;
    const items = sealed.face
      ? [
          {
            id: sealed.face,
            name: 'smile',
            layout: { eye: 0.5, mouth: 0.5, spacing: 0.5, size: 0.5 },
            materials: [{ material: 0, file: 'face-0.png' }],
            artifacts: Object.entries(faceFiles(sealed)).map(([name, bytes]) => ({
              name,
              sha256: sha256(bytes),
              url: `/api/studio/bodies/${job.id}/${version}/expressions/${sealed.face}/${name}`,
            })),
          },
        ]
      : [];
    return { items, selected: sealed.face, revision: sealed.face ? hex(`${sealed.face}:selected`) : '0' };
  };
  /** The fitted assembly of a job, as the parts and photo screens read it. */
  const nativeParts = (job) => {
    const sealed = job.current && job.versions[job.current];
    if (!sealed) return { status: 'running', parts: [], artifacts: [] };
    const files = {
      'model.glb': sealed.model,
      'body.glb': sealed.model,
      'front.png': sealed.front,
      'body-front.png': sealed.front,
    };
    const artifacts = Object.entries(files).map(([name, bytes]) => ({
      name,
      url: `/api/avatar-factory/jobs/${job.id}/native-parts/${job.current}/${name}`,
      sha256: sha256(bytes),
    }));
    const { bones } = stats(sealed.model);
    return {
      status: 'review_required',
      version: job.current,
      origin: 'generated_parts_fitted_to_meshy_body',
      rigged: true,
      bone_count: bones,
      parts: [{ slot: 'body', objects: ['Body'], available: true }],
      artifacts,
    };
  };
  /**
   * Whether assembling `job` sends paid requests (assembly_paid): the assembly makes the default faces not made yet,
   * which only the finished character has.
   */
  const assemblyPaid = (job) => job.stage !== 'complete';
  /**
   * Which production stages could run again: none here, since everything is saved or still running. With every file
   * saved, a stage costs only what the assembly it leads to costs (avatar_stage_resume).
   */
  const stages = (job) => {
    const busy = job.stage === 'assemble';
    const reason = busy ? '진행 중인 단계가 끝난 뒤 실행할 수 있습니다.' : '저장된 결과가 있습니다.';
    return {
      busy,
      recommended_stage: null,
      operation: null,
      actions: ['images', 'models', 'rig', 'assemble', 'expressions'].map((stage) => ({
        stage,
        enabled: false,
        reason,
        paid: assemblyPaid(job),
      })),
      saved: { images: 1, images_total: 1, models: 1, models_total: 1, rig: !busy },
    };
  };
  /** The photo each character was made from, as `/api/characters` lists it. */
  const character = (job) => ({
    id: job.character,
    name: job.name,
    revision: hex(`${job.character}:revision`),
    height_meters: null,
    pipeline_status: 'complete',
    rig_origin: 'meshy',
    model_id: null,
    model_sha256: null,
    operation: null,
    problems: [],
    next_actions: [],
    inspection: {},
    parts: [],
    body_coverage: 'unknown',
    review: {},
    provider: { stage: null, status: null, progress: null, task_id: null, http_status: null },
    motion_pack: { status: null, submitted_tasks: 0, max_new_tasks: null, clips: {}, tasks: {} },
    artifacts: [
      {
        id: 'reference',
        kind: 'image',
        bytes: (frontOf(job) ?? frontOf(hero)).length,
        url: `/api/characters/${job.character}/artifacts/reference`,
      },
    ],
  });
  // No provider keys: the screens show generation as unavailable, and nothing can start paid work.
  const capabilities = {
    character_pipeline: 'parts_to_character_v2',
    ready: false,
    image_configured: false,
    meshy_configured: false,
    tripo_configured: false,
    blender_available: false,
    storage_configured: true,
    model_providers: [],
    default_model_provider: 'meshy',
    meshy_balance: null,
    meshy_credit_estimate: { part: 20, rig: 5 },
    part_methods: { defaults: {} },
    image_provider: 'openai',
    image_model: 'gpt-image-1',
    meshy_model: 'meshy-7.1',
    slots: ['face', 'hairBack', 'hairFront', 'hat', 'top', 'bottom', 'shoes', 'body', 'hair'],
    design_prompt_defaults: {},
    next_actions: ['produce_images', 'produce_prepared'].map((id) => ({
      id,
      enabled: false,
      reason: '서버 설정 필요: OpenAI 키, Meshy 키',
    })),
  };
  /** The wardrobe's first part: a hat fitted to the hero's body in a job of its own. */
  const hatPartEntry = {
    job_id: hex('hat'),
    version: hex('hat:v1'),
    slot: 'hat',
    name: 'E2E 빨간 모자',
    character_name: null,
    fit_method: 'uniform-slot-v1',
    fit_check: { status: 'pass', failures: [] },
    shape: null,
    sha256: sha256(hat),
    created_at: created(22),
  };
  /** A hat whose limb check failed: operators see why; members wear it like any other. */
  const unfitPartEntry = {
    ...hatPartEntry,
    job_id: hex('unfit-hat'),
    version: hex('unfit-hat:v1'),
    name: 'E2E 뚫는 모자',
    fit_check: { status: 'fail', failures: ['모자가 머리를 뚫습니다.'] },
    created_at: created(21),
  };
  /** A hat an operator put in the trash: listed for nobody, and its file is served to operators only. */
  const trashedPartEntry = { ...hatPartEntry, job_id: hex('trashed-hat'), version: hex('trashed-hat:v1'), name: 'E2E 버린 모자' };
  /** The parts on offer, and one that could not be fitted, which only operators are told of. */
  const offered = [hatPartEntry, unfitPartEntry];
  const unfitted = { job_id: hex('loose-hat'), version: hex('loose-hat:v1'), slot: 'hat', name: 'E2E 맞추지 못한 모자', reason: 'fit_exception' };
  /** The wardrobe parts as `who` may see them (see the header). */
  const wardrobeParts = (who) =>
    who.member
      ? { parts: offered.map((entry) => ({ ...entry, fit_check: null })), unavailable: [] }
      : { parts: offered, unavailable: [unfitted] };
  const onOffer = (part) => offered.some((entry) => entry.job_id === part);
  /** A wardrobe hat's model below /api/. */
  const partFile = (entry) => `avatar-factory/jobs/${entry.job_id}/native-parts/${entry.version}/hat.glb`;
  const hatPreview = await picture('#e5534b');
  /** The hat is one colour region: its whole surface, in the mask's red channel. */
  const hatMask = await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } } })
    .png()
    .toBuffer();
  const wardrobeBody = {
    job_id: hero.id,
    version: bodyVersion,
    profile_id: `body-${hex('body')}`,
    body_sha256: sha256(body),
    geometry_sha256: sha256(`${hero.id}:geometry`),
    name: hero.name,
    body_type: 'female',
    registered_at: created(21),
  };

  /** The studio's API by path (below /api/), each answering `[status, body]` or a file. */
  const routes = [
    ['avatar-factory/jobs', () => [200, { jobs: jobs.map(record) }]],
    ['avatar-factory/jobs/:job', ({ job }) => job && [200, record(job)]],
    ...offered.map((entry) => [partFile(entry), () => ({ file: hat, type: 'model/gltf-binary' })]),
    [partFile(trashedPartEntry), (_params, _query, who) => !who.member && { file: hat, type: 'model/gltf-binary' }],
    [
      'avatar-factory/jobs/:job/artifacts/body-front.png',
      ({ job }) => job && { file: frontOf(job) ?? hero.versions[bodyVersion].front, type: 'image/png' },
    ],
    [
      'avatar-factory/jobs/:job/model-stats',
      ({ job }, query) => {
        const sealed = job?.versions[query.get('version')];
        return sealed && [200, stats(sealed.model)];
      },
    ],
    [
      'avatar-factory/jobs/:job/native-parts/:version/:file',
      ({ job, version, file }) => {
        const sealed = job?.versions[version];
        if (!sealed) return null;
        if (['front.png', 'body-front.png'].includes(file)) return { file: sealed.front, type: 'image/png' };
        return ['model.glb', 'body.glb'].includes(file) && { file: sealed.model, type: 'model/gltf-binary' };
      },
    ],
    ['avatar-factory/jobs/:job/native-parts', ({ job }) => job && [200, nativeParts(job)]],
    ['avatar-factory/jobs/:job/stages', ({ job }) => job && [200, stages(job)]],
    // A recovery is local work; the assembly it hands the job to is what may cost money.
    [
      'avatar-factory/jobs/:job/rig-transfer',
      ({ job }) => job && [200, { status: 'not_started', can_start: false, recommended_source: null, paid: assemblyPaid(job) }],
    ],
    ['avatar-factory/rig-transfer/sources', () => [200, { items: [] }]],
    ['avatar-factory/capabilities', () => [200, capabilities]],
    ['characters', () => [200, { characters: jobs.map(character) }]],
    [
      'characters/:character/artifacts/reference',
      ({ character: id }) => {
        const job = jobs.find((candidate) => candidate.character === id);
        return job && { file: frontOf(job) ?? frontOf(hero), type: 'image/png' };
      },
    ],
    [
      'avatar-factory/body-profile',
      () => [
        200,
        {
          revision: hex('profile'),
          body: {
            job_id: hero.id,
            version: bodyVersion,
            profile_id: wardrobeBody.profile_id,
            body_sha256: wardrobeBody.body_sha256,
          },
        },
      ],
    ],
    [
      'avatar-factory/wardrobe/bodies',
      () => [
        200,
        {
          revision: hex('bodies'),
          // Registered once: no earlier version of its geometry to answer to.
          bodies: [{ ...wardrobeBody, is_default: true, part_jobs: offered.length, aliases: [] }],
          default: { job_id: hero.id, version: bodyVersion },
        },
      ],
    ],
    [
      'avatar-factory/wardrobe/bodies/:job/parts',
      ({ job }, _query, who) => job === hero && [200, { body: wardrobeBody, ...wardrobeParts(who) }],
    ],
    // A hat hides no skin; its colour is one region.
    [
      'avatar-factory/wardrobe/bodies/:job/coverage/:part/:slot',
      ({ job, part, slot }) => job === hero && onOffer(part) && [200, { slot, hidden: {}, triangles: {}, covers_bottom: false }],
    ],
    [
      'avatar-factory/wardrobe/colors/:part/:slot',
      ({ part, slot }) =>
        onOffer(part) && [200, { slot, material: 0, regions: [{ index: 0, color: '#ed4238', share: 1, light: 0.4 }] }],
    ],
    ['avatar-factory/wardrobe/colors/:part/:slot/mask', ({ part }) => onOffer(part) && { file: hatMask, type: 'image/png' }],
    ['avatar-factory/wardrobe/previews/:part/:slot', ({ part }) => onOffer(part) && { file: hatPreview, type: 'image/png' }],
    ['avatar-factory/wardrobe/outfits', () => [200, { revision: '0', outfits: {} }]],
    [
      'studio/catalog',
      () => [
        200,
        {
          revision: hex('catalog'),
          items: {},
          characters: {},
          parts: Object.fromEntries(jobs.map((job) => [`${job.id}:body`, { name: job.name }])),
        },
      ],
    ],
    [
      'studio/bodies/:job/:version/expressions',
      ({ job, version }) => job && expressions(job, version) && [200, expressions(job, version)],
    ],
    // Faces live in object storage, and the character server streams them through its own origin, never a redirect.
    [
      'studio/bodies/:job/:version/expressions/:face/:file',
      ({ job, version, face, file }) => {
        const sealed = job?.versions[version];
        const bytes = sealed?.face === face && faceFiles(sealed)[file];
        return bytes && { file: bytes, type: file.endsWith('.png') ? 'image/png' : 'model/gltf-binary' };
      },
    ],
    [
      'studio/bodies/:job/:version/expression-generations',
      ({ job, version }) =>
        job?.versions[version] && [
          200,
          {
            items: [],
            batches: [],
            reference: { revision: '0', assets: [] },
            capabilities: { ready: false, reason: 'S3와 OpenAI 이미지 생성 연결이 필요합니다.' },
            defaults: Object.fromEntries(
              ['neutral', 'smile', 'cry', 'angry', 'surprise', 'blink'].map((name) => [name, `${name} face`]),
            ),
          },
        ],
    ],
    [
      'avatar-factory/jobs/:job/native-outfits/:version',
      ({ job, version }) => {
        const sealed = job?.versions[version];
        // Only the body is assembled, so nothing is worn over it.
        return sealed && [200, { version, body_sha256: sha256(sealed.model), revision: '0', slots: [] }];
      },
    ],
  ];

  function unsigned(request) {
    const { authorization = '', cookie } = request.headers;
    if (request.headers['x-api-key'] !== keys.apiKey) return 'no API key';
    if (request.headers['x-gateway-key'] !== keys.gatewayKey) return 'no gateway key';
    if (cookie) return 'a browser cookie';
    if (tokenless) return authorization ? 'a token this studio cannot check' : null;
    const [header, payload, signature] = authorization.replace(/^Bearer /, '').split('.');
    if (!payload || createHmac('sha256', jwtKey).update(`${header}.${payload}`).digest('base64url') !== signature)
      return 'a bad operator token';
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
    const valid =
      claims.iss === ISSUER && claims.aud === AUDIENCE && claims.roles?.includes('ADMIN') && claims.exp * 1000 > Date.now();
    return valid ? null : 'operator token claims auth.py would refuse';
  }
  /** Who the gateway signed the request for: a member's wardrobe read is marked `x-studio-scope: member`, and with a
   * token it carries MEMBER next to ADMIN as well (auth.py `_scoped`); any other request is the operator's. */
  function caller(request) {
    const marked = String(request.headers['x-studio-scope'] ?? '').trim().toLowerCase() === 'member';
    if (tokenless) return { member: marked };
    const payload = (request.headers.authorization ?? '').replace(/^Bearer /, '').split('.')[1];
    const roles = JSON.parse(Buffer.from(payload, 'base64url').toString()).roles ?? [];
    return { member: marked || roles.includes('MEMBER') };
  }

  function answer(request, response) {
    const url = new URL(request.url, 'http://fake');
    const send = (status, body, headers = {}) => {
      response.writeHead(status, { 'content-type': 'application/json', ...headers });
      response.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
    };
    /**
     * A file as the character server sends one from object storage (backend/src/services/remote_artifact.py): with its
     * ETag, unstored, and HEAD, If-None-Match and one byte range answered. A HEAD answer carries no body.
     */
    const sendFile = ({ file, type }) => {
      const etag = `"${sha256(file).slice(0, 32)}"`;
      const headers = { 'content-type': type, 'cache-control': 'private, no-store', 'accept-ranges': 'bytes', etag };
      const candidates = (request.headers['if-none-match'] ?? '').split(',').map((value) => value.trim().replace(/^W\//, ''));
      if (candidates.includes(etag) || candidates.includes('*')) return send(304, '', headers);
      const ifRange = request.headers['if-range'];
      if (request.method === 'GET' && request.headers.range && (!ifRange || ifRange === etag)) {
        const span = byteRange(request.headers.range, file.length);
        if (!span) return send(416, '', { ...headers, 'content-range': `bytes */${file.length}` });
        const [start, end] = span;
        return send(206, file.subarray(start, end + 1), {
          ...headers,
          'content-range': `bytes ${start}-${end}/${file.length}`,
          'content-length': end - start + 1,
        });
      }
      return send(200, file, { ...headers, 'content-length': file.length });
    };
    const path = url.pathname.replace(/^\/api\//, '');
    const refusal = url.pathname.startsWith('/api/') ? unsigned(request) : 'not an API path';
    if (refusal) {
      problems.push(`fake character server: ${request.method} ${url.pathname} refused, ${refusal}`);
      return send(401, { detail: 'Not authenticated' });
    }
    const segments = path.split('/');
    for (const [pattern, handle] of ['GET', 'HEAD'].includes(request.method) ? routes : []) {
      const wanted = pattern.split('/');
      if (wanted.length !== segments.length) continue;
      const params = {};
      const matches = wanted.every((part, index) => {
        if (!part.startsWith(':')) return part === segments[index];
        params[part.slice(1)] = part === ':job' ? byId(segments[index]) : segments[index];
        return true;
      });
      if (!matches) continue;
      const result = handle(params, url.searchParams, caller(request));
      if (!result) return send(404, { detail: 'Not Found' });
      if (!Array.isArray(result)) return sendFile(result);
      if (request.method === 'GET') return send(result[0], result[1]);
      // Only the character server's file routes answer HEAD.
      problems.push(`fake character server: nothing answers ${request.method} ${url.pathname}`);
      return send(405, { detail: 'Method Not Allowed' });
    }
    problems.push(`fake character server: nothing answers ${request.method} ${url.pathname}`);
    return send(404, { detail: 'Not Found' });
  }

  const server = createServer((request, response) => {
    try {
      answer(request, response);
    } catch (error) {
      problems.push(`fake character server: ${request.method} ${request.url} failed: ${error.message}`);
      if (!response.headersSent) response.writeHead(500).end();
    }
  });
  await new Promise((done) => server.listen(port, '127.0.0.1', done));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    keys,
    jwt: { issuer: ISSUER, audience: AUDIENCE },
    problems,
    /** The characters as the admin page names them. */
    names: { hero: hero.name, noWalk: jobs[1].name, unfinished: jobs[2].name },
    /** The wardrobe parts the header describes: what a member sees of each, and where its file is. */
    unfit: { name: unfitPartEntry.name, finding: unfitPartEntry.fit_check.failures[0], file: partFile(unfitPartEntry) },
    trashed: { name: trashedPartEntry.name, file: partFile(trashedPartEntry) },
    unfitted: { name: unfitted.name },
    reseal(name) {
      const job = jobs.find((candidate) => candidate.name === name);
      const version = hex(`${job.id}:${Object.keys(job.versions).length + 1}`);
      job.versions[version] = { model: second, face: hex(`${version}:smile`), front: frontOf(job) };
      job.current = version;
    },
    close: () =>
      new Promise((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const fake = await startFakeCharacterServer({ port: Number(process.argv[2] ?? 0), tokenless: process.argv[3] === 'tokenless' });
  if (process.send) {
    // Forked by scripts/character-e2e.mjs: each message may re-seal a character and is answered with the problems seen
    // so far. It ends with the test.
    const { url, keys, jwt, names, unfit, trashed, unfitted } = fake;
    process.send({ ready: { url, keys, jwt, names, unfit, trashed, unfitted } });
    process.on('message', ({ id, reseal }) => {
      if (reseal) fake.reseal(reseal);
      process.send({ id, problems: fake.problems });
    });
    process.on('disconnect', () => process.exit());
  } else {
    console.log(`fake character server at ${fake.url}; run the Rust server with
FACTORY_URL=${fake.url}
FACTORY_API_KEY=${fake.keys.apiKey}
FACTORY_GATEWAY_KEY=${fake.keys.gatewayKey}${fake.keys.jwtSecret ? `
FACTORY_JWT_SECRET=${fake.keys.jwtSecret}` : ''}`);
    setInterval(() => fake.problems.splice(0).forEach((problem) => console.warn(problem)), 1000);
  }
}
