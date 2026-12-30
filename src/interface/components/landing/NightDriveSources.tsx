/** The showcase film, lightest file first that the visitor's browser can play. */
export function NightDriveSources() {
  return (
    <>
      <source src="/film/night-drive-phone.mp4" type="video/mp4" media="(max-width: 760px)" />
      <source src="/film/night-drive.av1.mp4" type='video/mp4; codecs="av01.0.08M.10, mp4a.40.2"' />
      <source src="/film/night-drive.mp4" type="video/mp4" />
    </>
  );
}
