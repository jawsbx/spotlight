import type { AlbumPalette, ArtPattern, TrackInfo } from '../types/spotlight';

interface ArtworkStageProps {
  track: TrackInfo;
  palette: AlbumPalette;
  pattern: ArtPattern;
  isPlaying: boolean;
  compactMeta?: boolean;
}

export function ArtworkStage({
  track,
  palette,
  pattern,
  isPlaying,
  compactMeta = false,
}: ArtworkStageProps) {
  const artistImg = track.artistArt || track.albumArt;

  return (
    <section className="art-column" aria-label="Now playing artwork">
      {pattern === 'aura' && (
        <div className="pattern-aura-backdrop" aria-hidden="true">
          <img src={artistImg} alt="" />
        </div>
      )}

      <div className="art-showcase">
        {pattern === 'vinyl' && (
          <div className="pattern-vinyl">
            <div className={`vinyl-disc ${isPlaying ? 'is-playing' : ''}`}>
              <div className="vinyl-label">
                <img src={artistImg} alt={`${track.artist} artwork`} />
                <span className="vinyl-spindle" />
              </div>
            </div>
            <div className="vinyl-sleeve">
              <img src={track.albumArt} alt={`${track.album} album cover`} />
            </div>
          </div>
        )}

        {pattern === 'stage' && (
          <div className="pattern-stage">
            <div className="stage-artist-halo" aria-hidden="true">
              <img src={artistImg} alt="" />
            </div>
            <div className="stage-album-card">
              <img src={track.albumArt} alt={`${track.album} album cover`} />
            </div>
          </div>
        )}

        {pattern === 'collage' && (
          <div className="pattern-collage">
            <span className="collage-vibe-tag">{track.vibeTag}</span>
            <div className="collage-artist-frame">
              <img src={artistImg} alt={`${track.artist} portrait`} />
            </div>
            <div className="collage-album-frame">
              <img src={track.albumArt} alt={`${track.album} album cover`} />
            </div>
            <span className="collage-bpm-tag">{track.bpm} BPM</span>
          </div>
        )}

        {pattern === 'aura' && (
          <div className="pattern-aura-card">
            <img src={track.albumArt} alt={`${track.album} album cover`} />
          </div>
        )}

        {pattern === 'kaleido' && (
          <div className="pattern-kaleido">
            <div className="kaleido-tile">
              <img src={track.albumArt} alt="" />
            </div>
            <div className="kaleido-tile">
              <img src={track.albumArt} alt="" />
            </div>
            <div className="kaleido-tile">
              <img src={track.albumArt} alt="" />
            </div>
            <div className="kaleido-tile">
              <img src={track.albumArt} alt="" />
            </div>
            <div className="kaleido-center-medallion">
              <img src={artistImg} alt={`${track.artist} artwork`} />
            </div>
          </div>
        )}
      </div>

      <div className="track-meta">
        <h1 className="track-title">{track.title}</h1>
        <p className="track-artist">{track.artist}</p>
        <div className="track-album-row">
          <span>{track.album}</span>
          {track.releaseYear && (
            <>
              <span className="track-album-dot" />
              <span>{track.releaseYear}</span>
            </>
          )}
        </div>

        {!compactMeta && (
          <div className="palette-strip" title="Live album palette extracted from cover art">
            {palette.swatches.map((hex, idx) => (
              <span
                key={idx}
                className="palette-dot"
                style={{ backgroundColor: hex }}
              />
            ))}
            <span className="palette-label">{track.vibeTag}</span>
          </div>
        )}
      </div>
    </section>
  );
}
