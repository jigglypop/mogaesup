import {
  BufferGeometry, Color, Float32BufferAttribute, MeshBasicMaterial, Object3D,
  PlaneGeometry, Vector2, Vector3, type Material,
} from 'thousand/scene';

type Tint = string | number | Color;
type Basic = NonNullable<ConstructorParameters<typeof MeshBasicMaterial>[0]> & {
  vertexColors?: boolean; blending?: number; toneMapped?: boolean; fog?: boolean;
};
const turn = Math.PI * 2;
function attribute(values: number[], stride = 3) { return new Float32BufferAttribute(values, stride); }
function gridSurface(geometry: BufferGeometry, positions: number[], normals: number[], uv: number[], indices?: number[]) {
  geometry.setAttribute('position', attribute(positions));
  geometry.setAttribute('normal', attribute(normals));
  geometry.setAttribute('uv', attribute(uv, 2));
  if (indices) geometry.setIndex(indices);
}

export class LineBasicMaterial extends MeshBasicMaterial {
  override type = 'LineBasicMaterial';
  readonly isLineBasicMaterial = true;
  linewidth: number;
  constructor(options: Basic & { linewidth?: number } = {}) {
    super(options);
    this.linewidth = options.linewidth ?? 1;
    this.vertexColors = options.vertexColors ?? false;
    this.toneMapped = options.toneMapped ?? true;
    this.fog = options.fog ?? true;
    if (options.blending !== undefined) this.blending = options.blending;
  }
}
export class Line extends Object3D {
  override type = 'Line';
  readonly isLine = true;
  constructor(public geometry = new BufferGeometry(), public material: Material | Material[] = new LineBasicMaterial()) {
    super();
  }
}
export class LineLoop extends Line {
  override type = 'LineLoop';
  readonly isLineLoop = true;
}
export class LineSegments extends Line {
  override type = 'LineSegments';
  readonly isLineSegments = true;
}
export class Points extends Object3D {
  override type = 'Points';
  readonly isPoints = true;
  constructor(public geometry = new BufferGeometry(), public material: Material | Material[] = new MeshBasicMaterial()) {
    super();
  }
}
export class GridHelper extends LineSegments {
  override type = 'GridHelper';
  constructor(size = 10, divisions = 10, major: Tint = 0x444444, minor: Tint = 0x888888) {
    const segments = Math.max(1, Math.floor(divisions)), half = size / 2;
    const axis = new Color(major), regular = new Color(minor);
    const coords: number[] = [], colors: number[] = [];
    for (let i = 0; i <= segments; i++) {
      const v = i * size / segments - half;
      const c = 2 * i === segments ? axis : regular;
      coords.push(-half, 0, v, half, 0, v, v, 0, -half, v, 0, half);
      for (let j = 0; j < 4; j++) colors.push(c.r, c.g, c.b);
    }
    super(new BufferGeometry().setAttribute('position', attribute(coords)).setAttribute('color', attribute(colors)),
      new LineBasicMaterial({ vertexColors: true, toneMapped: false }));
  }
}
export class SpriteMaterial extends MeshBasicMaterial {
  override type = 'SpriteMaterial';
  readonly isSpriteMaterial = true;
  rotation: number;
  sizeAttenuation: boolean;
  constructor(options: Basic & { rotation?: number; sizeAttenuation?: boolean } = {}) {
    super({ ...options, transparent: options.transparent ?? true });
    this.rotation = options.rotation ?? 0;
    this.sizeAttenuation = options.sizeAttenuation ?? true;
    if (options.blending !== undefined) this.blending = options.blending;
    this.toneMapped = options.toneMapped ?? true;
    this.fog = options.fog ?? true;
  }
}
const spritePlane = new PlaneGeometry(1, 1);
export class Sprite extends Object3D {
  override type = 'Sprite';
  readonly isSprite = true;
  readonly geometry = spritePlane;
  readonly center = new Vector2(.5, .5);
  constructor(public material = new SpriteMaterial()) { super(); }
}
export class Fog {
  readonly isFog = true;
  readonly color: Color;
  constructor(color: Tint, public near = 1, public far = 1000) { this.color = new Color(color); }
  clone() { return new Fog(this.color, this.near, this.far); }
}

export class CircleGeometry extends BufferGeometry {
  override type = 'CircleGeometry';
  constructor(radius = 1, segments = 32, start = 0, sweep = turn) {
    super();
    const n = Math.max(3, Math.floor(segments));
    const coords = [0, 0, 0], normals = [0, 0, 1], uv = [.5, .5], indices: number[] = [];
    for (let i = 0; i <= n; i++) {
      const theta = start + sweep * i / n, x = Math.cos(theta), y = Math.sin(theta);
      coords.push(x * radius, y * radius, 0);
      normals.push(0, 0, 1);
      uv.push(.5 + .5 * x, .5 + .5 * y);
      if (i) indices.push(i, i + 1, 0);
    }
    gridSurface(this, coords, normals, uv, indices);
  }
}
export class RingGeometry extends BufferGeometry {
  override type = 'RingGeometry';
  constructor(inner = .5, outer = 1, segments = 32, bands = 1, start = 0, sweep = turn) {
    super();
    const n = Math.max(3, Math.floor(segments)), m = Math.max(1, Math.floor(bands));
    const coords: number[] = [], normals: number[] = [], uv: number[] = [], indices: number[] = [];
    for (let j = 0; j <= m; j++) {
      const r = inner + j * (outer - inner) / m;
      for (let i = 0; i <= n; i++) {
        const a = start + sweep * i / n, x = r * Math.cos(a), y = r * Math.sin(a);
        coords.push(x, y, 0); normals.push(0, 0, 1);
        uv.push(.5 + .5 * x / (outer || 1), .5 + .5 * y / (outer || 1));
        if (j && i) {
          const v = j * (n + 1) + i;
          indices.push(v - n - 2, v - 1, v - n - 1, v - 1, v, v - n - 1);
        }
      }
    }
    gridSurface(this, coords, normals, uv, indices);
  }
}
export class CapsuleGeometry extends BufferGeometry {
  override type = 'CapsuleGeometry';
  constructor(radius = 1, length = 1, capSegments = 4, radialSegments = 8) {
    super();
    const h = Math.max(1, Math.floor(capSegments)), n = Math.max(3, Math.floor(radialSegments));
    const coords: number[] = [], normals: number[] = [], uv: number[] = [], indices: number[] = [];
    for (let j = 0; j <= 2 * h + 1; j++) {
      const upper = j > h;
      const latitude = (j - h - Number(upper)) * Math.PI / (2 * h);
      const height = Math.sin(latitude), radial = Math.cos(latitude);
      for (let i = 0; i <= n; i++) {
        const theta = turn * i / n, x = Math.sin(theta) * radial, z = Math.cos(theta) * radial;
        coords.push(radius * x, radius * height + (upper ? length : -length) / 2, radius * z);
        normals.push(x, height, z); uv.push(i / n, j / (2 * h + 1));
        if (i && j) {
          const v = j * (n + 1) + i;
          if (j > 1) indices.push(v - n - 2, v - n - 1, v - 1);
          if (j <= 2 * h) indices.push(v - n - 1, v, v - 1);
        }
      }
    }
    gridSurface(this, coords, normals, uv, indices);
  }
}

export class IcosahedronGeometry extends BufferGeometry {
  override type = 'IcosahedronGeometry';
  constructor(radius = 1, detail = 0) {
    super();
    const r = (Math.sqrt(5) + 1) / 2;
    const points = [ [-1,r,0], [1,r,0], [-1,-r,0], [1,-r,0],
      [0,-1,r], [0,1,r], [0,-1,-r], [0,1,-r],
      [r,0,-1], [r,0,1], [-r,0,-1], [-r,0,1] ].map(([x,y,z]) => new Vector3(x,y,z));
    const upper = [11,5,1,7,10], lower = [9,4,2,6,8];
    const faces: number[][] = [];
    for (let i=0;i<5;i++) faces.push([0, upper[i]!, upper[(i+1)%5]!]);
    for (let i=0;i<5;i++) faces.push([upper[(2-i+5)%5]!, upper[(1-i+5)%5]!, lower[i]!]);
    for (let i=0;i<5;i++) faces.push([3, lower[i]!, lower[(i+1)%5]!]);
    for (let i=0;i<5;i++) faces.push([lower[(i+1)%5]!, lower[i]!, upper[(1-i+5)%5]!]);
    const coords: number[] = [], normals: number[] = [], uv: number[] = [];
    const n = Math.max(1, 1 + Math.trunc(detail));
    const triangle = (a: Vector3, b: Vector3, c: Vector3) => {
      const flat = n === 1 ? b.clone().sub(a).cross(c.clone().sub(a)).normalize() : undefined;
      for (const p of [a,b,c]) {
        const q = flat ?? p;
        coords.push(p.x*radius, p.y*radius, p.z*radius);
        normals.push(q.x,q.y,q.z);
        uv.push(.5 + Math.atan2(p.z,-p.x)/turn, .5 + Math.asin(Math.max(-1,Math.min(1,p.y)))/Math.PI);
      }
      const o=uv.length-6;
      if (Math.max(uv[o]!,uv[o+2]!,uv[o+4]!) - Math.min(uv[o]!,uv[o+2]!,uv[o+4]!) > .5)
        for (let k=o; k<uv.length; k+=2) if (uv[k]! < .5) uv[k] = uv[k]!+1;
    };
    for (const face of faces) {
      const a = points[face[0]!]!, b = points[face[1]!]!, c = points[face[2]!]!;
      const point = (i: number,j: number) => new Vector3(
        a.x*(n-i-j)+b.x*i+c.x*j, a.y*(n-i-j)+b.y*i+c.y*j, a.z*(n-i-j)+b.z*i+c.z*j,
      ).normalize();
      for (let j=0;j<n;j++) for (let i=0;i<n-j;i++) {
        const p = point(i+1,j), q = point(i,j+1);
        triangle(p,q,point(i,j));
        if (i+1<n-j) triangle(p,point(i+1,j+1),q);
      }
    }
    gridSurface(this, coords, normals, uv);
  }
}

export class EdgesGeometry extends BufferGeometry {
  override type = 'EdgesGeometry';
  constructor(geometry = new BufferGeometry(), thresholdAngle = 1) {
    super();
    const positions = geometry.getAttribute('position');
    if (!positions) return;
    const limit = Math.cos(thresholdAngle * Math.PI / 180);
    const edges = new Map<string,{ a: Vector3; b: Vector3; normal: Vector3; keep: boolean }>();
    const point = (i: number) => {
      const v = geometry.index?.getX(i) ?? i;
      return new Vector3(positions.getX(v),positions.getY(v),positions.getZ(v));
    };
    const key = (p: Vector3) => [p.x,p.y,p.z].map(v=>Math.round(v*1e6)).join(',');
    for (let i=0; i+2<(geometry.index?.count ?? positions.count); i+=3) {
      const p=point(i), q=point(i+1), r=point(i+2);
      const normal=q.clone().sub(p).cross(r.clone().sub(p)).normalize();
      if (!normal.lengthSq()) continue;
      const verts = [p,q,r];
      for (let j=0;j<3;j++) {
        const a=verts[j]!,b=verts[(j+1)%3]!, id=[key(a),key(b)].sort().join(':');
        const edge=edges.get(id);
        if (edge) edge.keep=normal.dot(edge.normal) <= limit;
        else edges.set(id,{a,b,normal,keep:true});
      }
    }
    const lines: number[] = [];
    for (const {a,b,keep} of edges.values()) if (keep) lines.push(a.x,a.y,a.z,b.x,b.y,b.z);
    this.setAttribute('position',attribute(lines));
  }
}
