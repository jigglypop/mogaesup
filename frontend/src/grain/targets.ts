import {
  DirectionalLight as Sun, LinearFilter, NearestFilter, OrthographicCamera, Texture, WebGLRenderer,
  type Light,
} from 'thousand/scene';

export class FramebufferTexture extends Texture {
  readonly isFramebufferTexture = true;
  constructor(width=1,height=1) {
    super({width,height,data:null});
    this.generateMipmaps = false;
    this.flipY = false;
    this.magFilter = this.minFilter = LinearFilter;
  }
}
export class DepthTexture extends FramebufferTexture {
  readonly isDepthTexture = true;
  constructor(width=1,height=1,type?:number) {
    super(width,height);
    if (type !== undefined) this.type = type;
    this.magFilter = this.minFilter = NearestFilter;
  }
}
export type LightShadow = Light['shadow'] & {
  camera: OrthographicCamera;
  autoUpdate: boolean;
  needsUpdate: boolean;
  radius: number;
};
export class DirectionalLight extends Sun {
  declare shadow: LightShadow;
  constructor(...args: ConstructorParameters<typeof Sun>) {
    super(...args);
    const {left,right,top,bottom,near,far} = this.shadow.camera;
    this.shadow = { ...this.shadow, camera:new OrthographicCamera(left,right,top,bottom,near,far),
      autoUpdate:true, needsUpdate:false, radius:1 };
  }
}

type Options = {
  type?: number; minFilter?: number; magFilter?: number; generateMipmaps?: boolean;
  depthBuffer?: boolean; depthTexture?: DepthTexture; samples?: number;
};
/** An independent output for a camera that renders to a sampled texture.
 * Allocated only for an explicit offscreen draw, never for the island canvas. */
export class RenderTarget {
  readonly isRenderTarget = true;
  readonly texture: FramebufferTexture;
  readonly depthTexture: DepthTexture | null;
  readonly depthBuffer: boolean;
  readonly samples: number;
  private renderer?: WebGLRenderer;
  private ready = false;
  private closed = false;
  constructor(public width=1, public height=1, options:Options = {}) {
    this.texture = new FramebufferTexture(width,height);
    this.texture.isRenderTargetTexture = true;
    this.texture.renderTarget = this;
    this.texture.type = options.type ?? this.texture.type;
    this.texture.magFilter = options.magFilter ?? LinearFilter;
    this.texture.minFilter = options.minFilter ?? LinearFilter;
    this.texture.generateMipmaps = options.generateMipmaps ?? false;
    this.depthBuffer = options.depthBuffer ?? true;
    this.depthTexture = options.depthTexture ?? null;
    this.samples = options.samples ?? 1;
  }
  setSize(width:number,height:number) {
    if (this.width === width && this.height === height) return;
    this.width = width;
    this.height = height;
    this.renderer?.setSize(width,height,false);
    for (const texture of [this.texture,this.depthTexture]) if (texture) {
      texture.width = width;
      texture.height = height;
      texture.needsUpdate = true;
    }
  }
  acquire() {
    if (this.closed) throw Error('Render target has been disposed');
    if (!this.renderer) {
      const canvas = document.createElement('canvas');
      const renderer = new WebGLRenderer({canvas,alpha:true,antialias:this.samples>1});
      this.renderer = renderer;
      renderer.setPixelRatio(1);
      renderer.setSize(this.width,this.height,false);
      this.texture.image = canvas;
      void renderer.waitUntilReady().then(()=>{this.ready=!this.closed;}).catch(error=>{
        if (!this.closed) console.error('Could not initialize target',error);
      });
    }
    return this.ready ? this.renderer : undefined;
  }
  dispose() {
    this.closed = true;
    this.renderer?.dispose();
    this.texture.dispose();
    this.depthTexture?.dispose();
    this.renderer = undefined;
  }
}
