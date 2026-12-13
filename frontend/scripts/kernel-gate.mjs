// Fail closed for new files in integer solver directories. Browser, geometry IO,
// controls and metrology tests have separate entry points, never an inline opt-out.
import { readFileSync, readdirSync } from 'node:fs';
import { resolve,relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';
import { parseAst } from 'vite';
import { strict as assert } from 'node:assert';

const root=fileURLToPath(new URL('../src/grain/',import.meta.url));
const boundary=new Set(['rewind/bridge.ts']);
const files=['assets','materials','rewind'].flatMap(dir=>readdirSync(resolve(root,dir),{recursive:true})
  .filter(s=>/\.(ts|wgsl)$/.test(s)&&!s.endsWith('.test.ts'))
  .map(s=>dir+'/'+s.replaceAll('\\','/'))).filter(s=>!boundary.has(s)).sort();
files.push('animation.ts');
const bad=/\b(?:f16|f32|f64|float(?:16|32|64)?|double|Float(?:16|32|64)Array|NaN|Infinity|Complex|Fraction|Ratio|sin|cos|tan|asin|acos|atan2?|sinh|cosh|tanh|exp2?|exp(?:m1)?|log(?:2|10|1p)?|pow|sqrt|inverseSqrt|hypot|PI|E|random|randomUUID|getRandomValues|Date|performance|now|deltaTime|elapsedTime|dt|parseFloat|fround|toFixed|vec[234][fh]|mat[234]x[234][fh])\b|π/gu;
const decimal=/(?:\b[0-9][0-9_]*\.[0-9_]*|(?<![\w.])\.[0-9][0-9_]*|\b[0-9][0-9_]*[eE][+-]?[0-9_]+|\b[0-9]+[fh]\b)/g;
function maskComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,v=>v.replace(/[^\n]/g,' '));
}
function check(source,wgslOnly=false) {
  const errors=[];
  const report=(at,why)=>errors.push(source.slice(0,at).split('\n').length+' '+why);
  const text=maskComments(source);
  for(const rx of [bad,decimal]) for(const match of text.matchAll(rx))report(match.index,match[0]);
  if(wgslOnly)return errors;
  const js=stripTypeScriptTypes(source,{mode:'transform'});
  const tree=parseAst(js);
  const divs=[],maps=new Set(),bigints=new Set();
  for(const found of source.matchAll(/(\w+)\s*\??:\s*(?:Readonly)?(?:Map|Set)\s*</g))maps.add(found[1]);
  const children=node=>Object.values(node).flatMap(v=>Array.isArray(v)?v:[v]).filter(v=>v&&typeof v.type==='string');
  const name=node=>node?.name??node?.property?.name;
  const big=node=>node && (typeof node.value==='bigint' || node.bigint!=null ||
    (node.type==='CallExpression'&&name(node.callee)==='BigInt') ||
    (node.type==='Identifier'&&bigints.has(node.name)) ||
    node.type==='BinaryExpression'&&(big(node.left)||big(node.right)) ||
    node.type==='UnaryExpression'&&big(node.argument));
  function walk(node) {
    if (node.type==='VariableDeclarator' || node.type==='PropertyDefinition'){
      const value=node.init??node.value;
      const id=name(node.id??node.key);
      if(['Map','WeakMap','Set','WeakSet'].includes(name(value?.callee)))maps.add(id);
      if(big(value))bigints.add(id);
    }
    if(['BinaryExpression','AssignmentExpression'].includes(node.type)){
      if(['/','/='].includes(node.operator))divs.push(node);
      if(node.operator.startsWith('**'))report(node.start,'exponentiation');
    }
    if(node.type==='MemberExpression' && node.computed && typeof node.property.value==='string' && bad.test(node.property.value))
      report(node.start,'forbidden property');
    if(node.type==='ForInStatement')report(node.start,'unstable key order');
    if(node.type==='ForOfStatement'){
      const rhs=js.slice(node.right.start,node.right.end);
      if(!rhs.includes('.sort(')&& (maps.has(name(node.right))||maps.has(name(node.right?.callee?.object))||/\.(?:keys|values)\(\)/.test(rhs)))
        report(node.right.start,'order explicitly '+rhs);
    }
    if(node.type==='CallExpression'&&name(node.callee)==='forEach' && maps.has(name(node.callee.object)))
      report(node.start,'unordered collection traversal');
    children(node).forEach(walk);
  }
  walk(tree);
  for(const n of divs)if(!big(n.left)&&!big(n.right))report(n.start,'ordinary division '+js.slice(n.start,n.end).slice(0,68));
  return errors;
}
for(const token of ['f32','f64','Math.sin','Math.cos','Math.tan','Math.atan','Math.sqrt','Math.pow','Math.exp','Math.log',
  'Complex','Ratio','Fraction','Date.now','Math.random','Infinity','dt','1.2','1e-5','Math.PI','7/2','2**4','new Float32Array(1)'])
  assert.ok(check('const value='+token+';').length,token);
assert.ok(check('const m=new Map();for(const v of m){}').length);
assert.ok(check('const k = '+String.fromCharCode(96)+'fn q(x:f32) {}'+String.fromCharCode(96)).length);
assert.deepEqual(check('const q=Number(BigInt(7)/BigInt(2));'),[]);
for(const key of ['materials/table.ts','materials/kernel.ts','materials/optics.ts','assets/seam.ts','assets/gpu.ts','rewind/index.ts'])
  assert.ok(files.includes(key),'missing '+key);
let count=0;
for(const file of files){
  const path=resolve(root,file);
  const errors=check(readFileSync(path,'utf8'),file.endsWith('.wgsl'));
  for(const message of errors.slice(0,24))console.error(relative(root,path)+':'+message);
  count+=errors.length;
}
console.log(JSON.stringify({kernelFiles:files.length,violations:count,files}));
if(count)process.exitCode=1;
