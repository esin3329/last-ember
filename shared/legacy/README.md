# 이전 수치의 엔진 (v2~v5 리플레이 전용)

커밋 `60e044c`의 `shared/{sim,defs,replay,rng,input}.ts`를 그대로 복사한 동결본이다. 연쇄 번개에 대상 수 제한이 있던 규칙이다.

- **고치지 않는다.** 한 줄만 달라져도 저장된 입력이 다른 판이 된다. `shared/test/legacy.test.ts`가 옛 서버에서 녹화한 판으로 확인한다.
- 재생에만 쓴다. `../replayEngine.ts`를 거쳐 고른다. 발급·검증은 이 코드를 쓰지 않는다.
- C# 동결본은 `csharp/LastEmber.Core/Legacy/`에 있다.
