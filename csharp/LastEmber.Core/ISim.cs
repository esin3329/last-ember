// 화면(Unity)이 시뮬레이션에서 읽고 호출하는 부분. 지금 엔진(Sim)과 동결한 옛 엔진(Legacy.Sim)을
// 같은 렌더러로 보여 주기 위한 것이다. 상태 타입(Player, Enemy, SimEvent 등)은 두 엔진이 함께 쓴다.

using System.Collections.Generic;

namespace LastEmber.Core
{
    public interface ISim
    {
        Phase Phase { get; }
        int Tick { get; }
        int Segment { get; }
        int SegmentFrames { get; }
        bool SegmentDue { get; }
        bool BossSpawned { get; }
        int Kills { get; }
        int Score { get; }
        Player Player { get; }
        int[] Levels { get; }
        List<int> Choices { get; }
        List<Enemy> Enemies { get; }
        List<Bullet> Bullets { get; }
        List<Gem> Gems { get; }
        List<Chest> Chests { get; }
        List<SimEvent> Events { get; }

        void BeginSegment(int seed);
        void Step(InputFrame inp);
        int OrbitBlades(double[] dirs);
        double OrbitRadiusNow();
        RunResult Result();
    }

    /// <summary>리플레이를 재생할 엔진을 기록의 규칙 버전으로 고른다. 재생 전용이다.</summary>
    public static class Playback
    {
        /// <summary>
        /// 재생할 수 없는 버전이면 null. v6·v7은 지금 엔진, v2·v3은 옛 엔진이다.
        /// v4·v5는 웹 전용 버전이라 Unity(이 코어)는 예전에도 재생하지 않았다.
        /// </summary>
        public static ISim Create(int version, int seed, bool emit = true)
        {
            int frames = Defs.SegmentFramesFor(version);
            if (frames >= 0) return new Sim(seed, emit, frames);
            frames = Legacy.Defs.SegmentFramesFor(version);
            return frames >= 0 ? new Legacy.Sim(seed, emit, frames) : null;
        }

        public static bool Supports(int version)
        {
            return Defs.SegmentFramesFor(version) >= 0 || Legacy.Defs.SegmentFramesFor(version) >= 0;
        }
    }
}
