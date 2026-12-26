// The wide Blog cover repositions the layers of the portrait "日行" art.
// Sample the original at its native aspect ratio, including the two birds.
export function Cover() {
  return (
    <svg
      className="cover"
      viewBox="0 0 805 296"
      role="img"
      aria-label="蓝天上两只鸟飞过，山丘后升起一轮太阳"
    >
      <title>日行</title>
      <defs>
        <image id="day" href="/visuals/b.png" width="734" height="1056" />
        {/* Alpha masks isolate the overlapping foreground layers from the flattened artwork. */}
        <filter id="grass" colorInterpolationFilters="sRGB">
          <feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 16 0 0 -13.5" />
        </filter>
        <filter id="slope" colorInterpolationFilters="sRGB">
          <feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  -7 7 0 0 -1.1" />
        </filter>
        <filter id="near" colorInterpolationFilters="sRGB">
          <feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  -4 0 0 0 1.6" />
        </filter>
        <filter id="cloud" colorInterpolationFilters="sRGB">
          <feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  6 6 6 0 -16.7" />
        </filter>
      </defs>
      <svg
        aria-hidden="true"
        width="805"
        height="296"
        viewBox="0 0 734 160"
        preserveAspectRatio="none"
      >
        <use href="#day" />
      </svg>
      <svg aria-hidden="true" y="125" width="805" height="180" viewBox="0 442 734 164">
        <use href="#day" />
      </svg>
      <svg aria-hidden="true" y="182" width="380" height="115" viewBox="0 637 346.5 105">
        <use filter="url(#grass)" href="#day" />
      </svg>
      <svg aria-hidden="true" x="520" y="155" width="285" height="142" viewBox="474 599 260 129.5">
        <use filter="url(#slope)" href="#day" />
      </svg>
      <svg aria-hidden="true" y="239" width="230" height="58" viewBox="0 862 210 53">
        <use filter="url(#near)" href="#day" />
      </svg>
      <svg aria-hidden="true" x="508" y="33" width="134" height="67" viewBox="360 178 214 107">
        <use href="#day" />
      </svg>
      <svg
        aria-hidden="true"
        x="508"
        y="33"
        width="134"
        height="67"
        viewBox="360 178 214 107"
        transform="translate(0 200) scale(1 -1)"
      >
        <use href="#day" />
      </svg>
      <svg aria-hidden="true" x="76" y="38" width="144" height="34" viewBox="68 169 180 42">
        <use href="#day" />
      </svg>
      <svg aria-hidden="true" x="603" y="105" width="132" height="31" viewBox="491 293 155 36">
        <use filter="url(#cloud)" href="#day" />
      </svg>
      <svg aria-hidden="true" x="281" y="88" width="30" height="16" viewBox="187 318 36 19">
        <use href="#day" />
      </svg>
      <svg aria-hidden="true" x="321" y="61" width="42" height="22" viewBox="233 279 51 26">
        <use href="#day" />
      </svg>
    </svg>
  );
}
