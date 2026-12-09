import { drawFixture } from '../src/media/editor.js';
import { encodeImage } from '../src/media/image.js';

export const catalogue={
  collection:'winter-fabric',
  variants:[
    {id:'coat',revision:'sample-b',reference:'coat-proof',title:'合成秋冬夹克',requireDetail:true,
      contributors:['desk','studio'],areas:[
        {id:'body',box:{x:1,y:2,width:15,height:12},maxDelta:8,maxMisses:0},
        {id:'trim',box:{x:17,y:2,width:3,height:12},maxDelta:12,maxMisses:4},
      ]},
    {id:'scarf',revision:'sample-a',reference:'scarf-proof',title:'合成围巾',requireDetail:false,
      contributors:['desk'],areas:[{id:'body',box:{x:0,y:0,width:9,height:5},maxDelta:2,maxMisses:0}]},
  ],
};

const coatBase={width:20,height:17,product:'coat',revision:'sample-b',source:'coat-proof',
  background:'#424D62',rectangles:[{box:{x:17,y:2,width:3,height:12},colour:'#51340D'}]};
export const original={...coatBase,id:'coat-proof',origin:'photograph',author:'desk',purpose:'reference',source:''};
export const hero={...coatBase,id:'coat-hero',origin:'render',author:'studio',purpose:'hero'};
export const detail={...coatBase,id:'coat-detail',origin:'photograph',author:'desk',purpose:'detail'};
export const faded={...hero,rectangles:[...hero.rectangles,{box:{x:10,y:6,width:3,height:3},colour:'#F05043'}]};
export const scarf={width:10,height:6,product:'scarf',revision:'sample-a',source:'scarf-proof',
  id:'scarf-hero',origin:'photograph',purpose:'hero',author:'desk',background:'#A1B99C',rectangles:[]};
export const scarfProof={...scarf,id:'scarf-proof',source:'',purpose:'reference'};
export const notices=[{image:'coat-hero',label:'演示效果图',origin:'render'}];

export function packet(value:unknown) {
  return encodeImage(drawFixture(value));
}

export function files() {
  return [original,hero,detail,scarf,scarfProof].map(packet);
}
