/*
 * Bends the backdrop near the pill's rim, for the browser's stand-in glass.
 * Red pushes sideways, green pushes up and down, and mid-grey leaves it alone.
 */
const MAP = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" preserveAspectRatio="none">
<defs>
<linearGradient id="x"><stop offset="0" stop-color="#f00"/><stop offset=".1" stop-color="#800000"/><stop offset=".9" stop-color="#800000"/><stop offset="1" stop-color="#000"/></linearGradient>
<linearGradient id="y" x2="0" y2="1"><stop offset="0" stop-color="#0f0"/><stop offset=".22" stop-color="#008000"/><stop offset=".78" stop-color="#008000"/><stop offset="1" stop-color="#000"/></linearGradient>
</defs>
<rect width="200" height="100" fill="url(#x)"/>
<rect width="200" height="100" fill="url(#y)" style="mix-blend-mode:screen"/>
</svg>`;

export function LensFilter() {
  return (
    <svg width="0" height="0" className="absolute" aria-hidden="true">
      <filter id="lens-bend" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
        <feImage
          href={`data:image/svg+xml,${encodeURIComponent(MAP)}`}
          x="0"
          y="0"
          width="100%"
          height="100%"
          preserveAspectRatio="none"
          result="map"
        />
        <feDisplacementMap in="SourceGraphic" in2="map" scale="46" xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </svg>
  );
}
