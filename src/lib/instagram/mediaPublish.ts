// 컨테이너가 FINISHED 여도 media_publish 가 "Media ID is not available"(code 9007)로
// 튕기는 일이 있다(2026-12-23 자동 발행 실패). 잠깐 뒤면 되는 오류라 다시 시도한다.
// 게시되지 않았다는 응답이고 컨테이너는 한 번만 게시되므로 중복 게시는 생기지 않는다.
export async function mediaPublish(
  url: string,
  init: RequestInit,
  delaysMs = [5000, 10000, 15000],
) {
  for (let i = 0; ; i++) {
    const data = await (await fetch(url, init)).json();
    const notReady = data.error?.code === 9007 || /Media ID is not available/i.test(data.error?.message ?? '');
    if (!notReady || i >= delaysMs.length) return data;
    console.warn(`[Instagram] media_publish 준비 안 됨 — ${delaysMs[i] / 1000}초 뒤 다시 시도 (${i + 1}/${delaysMs.length})`);
    await new Promise(r => setTimeout(r, delaysMs[i]));
  }
}
