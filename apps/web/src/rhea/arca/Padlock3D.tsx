// A padlock drawn with CSS 3D transforms: stacked slices give it depth without a library
// or inline styles (the CSP forbids them). Decorative; the status line says what happens.
const slices = Array.from({ length: 14 }, (_, index) => index);

export default function Padlock3D({ open }: { open: boolean }) {
  return (
    <div className="padlock" data-open={open} aria-hidden="true">
      <div className="padlock-scene">
        <div className="padlock-shackle">{slices.map(index => <i key={index} />)}</div>
        <div className="padlock-body">
          {slices.map(index => <i key={index} />)}
          <span className="padlock-hole" />
          <span className="padlock-key"><b /></span>
        </div>
        <div className="padlock-shadow" />
      </div>
    </div>
  );
}
