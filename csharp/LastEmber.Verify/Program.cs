// 교차 검증: TypeScript 시뮬레이션이 만든 리플레이(fixtures.json)를 C# 코어로 재실행해서
// 점수·처치 수·틱 수·체크섬이 전부 같은지 확인한다. 하나라도 다르면 종료 코드 1.
//
//   npm run verify:csharp
//
// 인자로 파일을 여러 개 받는다. v2~v5 기록(shared/test/fixtures/legacy-replays.json)은 동결한 옛 코어로 재실행한다.

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text.Json;
using LastEmber.Core;

static class Program
{
    static int Main(string[] args)
    {
        string[] paths = args.Length > 0 ? args : new[] { Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "fixtures.json") };
        int failures = 0;

        // 1) 입력 코드 왕복
        for (int code = 0; code < 128; code++)
        {
            if (InputFrame.IsValidCode(code) && InputFrame.Decode(code).Encode() != code)
            {
                Console.WriteLine($"FAIL input code {code} does not round-trip");
                failures++;
            }
        }

        var watch = new Stopwatch();
        long totalTicks = 0;
        foreach (string path in paths)
        {
        using JsonDocument doc = JsonDocument.Parse(File.ReadAllText(path));
        JsonElement root = doc.RootElement;

        // 2) RNG 기준값(TS가 만든 fixtures.json에만 있다)
        if (root.TryGetProperty("rng", out JsonElement expectedRng))
        {
            var rng = new Rng(1);
            for (int i = 0; i < expectedRng.GetArrayLength(); i++)
            {
                uint got = rng.NextU32();
                if (got != expectedRng[i].GetUInt32())
                {
                    Console.WriteLine($"FAIL rng[{i}]: expected {expectedRng[i].GetUInt32()}, got {got}");
                    failures++;
                }
            }
        }

        // 3) 리플레이 재실행
        foreach (JsonElement run in root.GetProperty("runs").EnumerateArray())
        {
            int seed = run.GetProperty("seed").GetInt32();
            int version = run.GetProperty("version").GetInt32();
            int segmentFrames = run.GetProperty("segmentFrames").GetInt32();
            bool legacy = version < Defs.SingleSeedSimVersion;
            int known = legacy ? LastEmber.Core.Legacy.Defs.SegmentFramesFor(version) : Defs.SegmentFramesFor(version);
            // v4·v5는 웹 전용이라 C#에 버전 규칙이 없다. 엔진 일치만 확인한다.
            bool webOnly = version == 4 || version == 5;
            if (!webOnly && known != segmentFrames)
            {
                Console.WriteLine($"FAIL version {version}: fixture segmentFrames {segmentFrames}, C# rules {known}");
                failures++;
                continue;
            }
            var inputs = new List<int>();
            foreach (JsonElement v in run.GetProperty("inputs").EnumerateArray()) inputs.Add(v.GetInt32());
            var segmentSeeds = new List<int>();
            foreach (JsonElement v in run.GetProperty("segmentSeeds").EnumerateArray()) segmentSeeds.Add(v.GetInt32());
            JsonElement exp = run.GetProperty("result");

            watch.Start();
            RunResult got = legacy
                ? LastEmber.Core.Legacy.Replay.Simulate(seed, inputs, segmentFrames, segmentSeeds)
                : Replay.Simulate(seed, inputs, segmentFrames, segmentSeeds);
            watch.Stop();
            totalTicks += got.Ticks;

            bool same =
                got.Score == exp.GetProperty("score").GetInt32() &&
                got.Kills == exp.GetProperty("kills").GetInt32() &&
                got.Ticks == exp.GetProperty("ticks").GetInt32() &&
                got.Level == exp.GetProperty("level").GetInt32() &&
                got.Won == exp.GetProperty("won").GetBoolean() &&
                got.Finished == exp.GetProperty("finished").GetBoolean() &&
                got.Checksum == exp.GetProperty("checksum").GetUInt32();

            string outcome = got.Won ? "won " : got.Finished ? "dead" : "open";
            Console.WriteLine($"{(same ? "ok  " : "FAIL")} v{version} seed {seed,11}  {outcome} {got.Ticks,6} ticks  score {got.Score,6}  checksum {got.Checksum}");
            if (!same)
            {
                Console.WriteLine($"     expected ticks {exp.GetProperty("ticks").GetInt32()} score {exp.GetProperty("score").GetInt32()} checksum {exp.GetProperty("checksum").GetUInt32()}");
                failures++;
            }
        }
        }

        double us = totalTicks > 0 ? watch.Elapsed.TotalMilliseconds * 1000 / totalTicks : 0;
        Console.WriteLine();
        Console.WriteLine(failures == 0
            ? $"C# 결과가 TypeScript와 일치합니다. ({totalTicks} ticks, 틱당 {us:F1}us)"
            : $"불일치 {failures}건");
        return failures == 0 ? 0 : 1;
    }
}
