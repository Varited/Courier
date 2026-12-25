import day from '../assets/courier-day.png';
import night from '../assets/courier-night.png';
import plane from '../assets/plane.png';

/** The paper plane from `logo.png`. `size` is its width. */
export function CourierMark({ size = 28 }: { size?: number }) {
  return <img src={plane} width={size} height={Math.round(size * 0.72)} alt="" draggable={false} className="block shrink-0" />;
}

/** The plane and the lettering, for where Courier introduces itself. */
export function CourierLogo() {
  return (
    <div role="img" aria-label="Courier by Varited" className="flex items-center justify-center gap-3">
      <CourierMark size={92} />
      <img src={day} alt="" draggable={false} className="w-40 [.theme-dark_&]:hidden" />
      <img src={night} alt="" draggable={false} className="hidden w-40 [.theme-dark_&]:block" />
    </div>
  );
}
