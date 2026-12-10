// 동결: 커밋 60e044c의 Input.cs의 Replay (v2·v3 리플레이 재생 전용, 고치지 않는다). shared/legacy/README.md 참고.
using System.Collections.Generic;

namespace LastEmber.Core.Legacy
{
    public static class Replay
    {
        /// <summary>v2 규칙(구간 시드 없음)으로 재실행한다.</summary>
        public static RunResult Simulate(int seed, IReadOnlyList<int> runs)
        {
            return Simulate(seed, runs, 0, null);
        }

        /// <summary>
        /// 시드와 RLE 입력으로 처음부터 끝까지 시뮬레이션을 돌려 결과를 낸다.
        /// v3(segmentFrames &gt; 0)에서는 입력 프레임이 segmentFrames개 소비될 때마다 segmentSeeds를 차례로 쓰고,
        /// 시드가 모자라면 그 자리에서 멈춰 Finished=false 결과를 돌려준다(shared/replay.ts와 같다).
        /// </summary>
        public static RunResult Simulate(int seed, IReadOnlyList<int> runs, int segmentFrames, IReadOnlyList<int> segmentSeeds)
        {
            var sim = new Sim(seed, false, segmentFrames);
            int nextSeed = 0;
            for (int i = 0; i + 1 < runs.Count; i += 2)
            {
                InputFrame frame = InputFrame.Decode(runs[i]);
                for (int c = runs[i + 1]; c > 0; c--)
                {
                    if (sim.SegmentDue)
                    {
                        if (segmentSeeds == null || nextSeed >= segmentSeeds.Count) return sim.Result();
                        sim.BeginSegment(segmentSeeds[nextSeed++]);
                    }
                    sim.Step(frame);
                    if (sim.Phase == Phase.Dead || sim.Phase == Phase.Won) return sim.Result();
                }
            }
            return sim.Result();
        }
    }
}
