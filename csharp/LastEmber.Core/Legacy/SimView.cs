// Sim의 필드를 ISim으로 드러낸다. 로직은 Sim.cs에만 둔다.

using System.Collections.Generic;

namespace LastEmber.Core.Legacy
{
    public sealed partial class Sim : ISim
    {
        Phase ISim.Phase => Phase;
        int ISim.Tick => Tick;
        int ISim.Segment => Segment;
        int ISim.SegmentFrames => SegmentFrames;
        bool ISim.BossSpawned => BossSpawned;
        int ISim.Kills => Kills;
        int ISim.Score => Score;
        Player ISim.Player => Player;
        int[] ISim.Levels => Levels;
        List<int> ISim.Choices => Choices;
        List<Enemy> ISim.Enemies => Enemies;
        List<Bullet> ISim.Bullets => Bullets;
        List<Gem> ISim.Gems => Gems;
        List<Chest> ISim.Chests => Chests;
        List<SimEvent> ISim.Events => Events;
    }
}
