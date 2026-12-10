import { DynamicEnum, ContDynamicEnum, MusicSheet } from "opensheetmusicdisplay";
import { compileDynamics, ScoreDynamics } from "./ScoreDynamics";
describe("score dynamics",()=>{
  test("unmarked scores retain previous gain",()=>expect(compileDynamics([])(4)).toBe(1));
  test("written markings persist until the next mark",()=>{
    const gain=compileDynamics([{time:0,gain:.4},{time:1,gain:.85}]);
    expect(gain(.5)).toBeCloseTo(.4);
    expect(gain(1)).toBeCloseTo(.85);
  });
  test("hairpin interpolates to explicit target; seek gives same result",()=>{
    const gain=compileDynamics([{time:0,gain:.4},{time:0,end:1,increasing:true},{time:1,gain:.8}]);
    expect(gain(.5)).toBeCloseTo(.6);
    expect(gain(2)).toBeCloseTo(.8);
    expect(gain(.25)).toBeCloseTo(.5);
  });
  test("unmarked hairpin target is inferred and persists",()=>{
    const gain=compileDynamics([{time:0,gain:.7},{time:1,end:2,increasing:false}]);
    expect(gain(1.5)).toBeCloseTo(.6);
    expect(gain(3)).toBeCloseTo(.5);
  });
  test("single piano dynamics lane applies to both hands, not singer",()=>{
    const sheet={Instruments:[{Staves:[{idInMusicSheet:0}]},{Staves:[{idInMusicSheet:1},{idInMusicSheet:2}]}],
      TimestampSortedDynamicExpressionsList:[
        {staffNumber:1,instantaneousDynamicExpression:{DynEnum:DynamicEnum.p,SoundDynamic:0,ParentMultiExpression:{AbsolutePlaybackTimestamp:{RealValue:0}}}},
        {staffNumber:1,continuousDynamicExpression:{DynamicType:ContDynamicEnum.crescendo,StartMultiExpression:{AbsolutePlaybackTimestamp:{RealValue:0}},EndMultiExpression:{AbsolutePlaybackTimestamp:{RealValue:1}}}}
      ]} as unknown as MusicSheet;
    const d=new ScoreDynamics(sheet);
    expect(d.eventCount).toBe(2);
    expect(d.gain(0,.5)).toBe(1);
    expect(d.gain(1,.5)).toBeCloseTo(.5);
    expect(d.gain(2,.5)).toBeCloseTo(.5);
  });
  test("independent staff markings and explicit sound dynamics",()=>{
    const mark=(staffNumber:number,DynEnum:DynamicEnum,SoundDynamic:number)=>({staffNumber,instantaneousDynamicExpression:{DynEnum,SoundDynamic,ParentMultiExpression:{AbsolutePlaybackTimestamp:{RealValue:0}}}});
    const d=new ScoreDynamics({Instruments:[{Staves:[{idInMusicSheet:0},{idInMusicSheet:1}]}],
      TimestampSortedDynamicExpressionsList:[mark(0,DynamicEnum.p,0),mark(1,DynamicEnum.f,100)]} as unknown as MusicSheet);
    expect(d.gain(0,0)).toBeCloseTo(.4);
    expect(d.gain(1,0)).toBeCloseTo(90/127);
  });
});
