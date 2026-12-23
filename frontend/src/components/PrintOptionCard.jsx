import { FileText, Image as ImageIcon, Eye, Trash2, Palette, Contrast, BookOpen, File } from 'lucide-react';
import { calculateItemPrice, formatINR, PAPER_LABELS } from '../utils/pricing';
import { formatFileSize, isImageFile } from '../utils/fileStore';

export default function PrintOptionCard({ item, index, rates, onChange, onRemove, onPreview, t }) {
  const calc = calculateItemPrice(item, rates);
  const isImg = isImageFile(item.type, item.name);

  const update = (patch) => onChange(item.id, patch);

  return (
    <div className="doc-option-card">
      {/* Header row */}
      <div className="row-between" style={{ alignItems: 'flex-start' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
          <div
            style={{
              width: 42,
              height: 42,
              borderRadius: 11,
              background: isImg ? '#f9ebe2' : '#f3eae0',
              color: isImg ? '#8c3f24' : '#6b4423',
              display: 'grid',
              placeItems: 'center',
              flexShrink: 0,
            }}
          >
            {isImg ? <ImageIcon size={20} /> : <FileText size={20} />}
          </div>
          <div style={{ minWidth: 0 }}>
            <div
              style={{
                fontWeight: 700,
                fontSize: '0.92rem',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
              title={item.name}
            >
              {index + 1}. {item.name}
            </div>
            <div className="muted" style={{ fontSize: '0.76rem', display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 2 }}>
              <span>{formatFileSize(item.size)}</span>
              <span>•</span>
              <span>
                {item.detectingPages
                  ? t('detectingPages')
                  : `${calc.selectedPages} ${t('pages')} (${calc.sheetsPerCopy} ${t('sheets')})`}
              </span>
            </div>
          </div>
        </div>

        <div className="row-gap">
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontWeight: 800, fontSize: '1.05rem', color: '#6b4423' }}>
              {formatINR(calc.total)}
            </div>
            <div style={{ fontSize: '0.7rem', color: '#846d59' }}>
              {formatINR(calc.unitTotal)} {t('copySummary')}
            </div>
          </div>
          {onPreview && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onPreview(item)}
              title={t('preview')}
              style={{ padding: '7px 9px' }}
            >
              <Eye size={15} />
            </button>
          )}
          <button
            type="button"
            className="btn btn-danger-soft btn-sm"
            onClick={() => onRemove(item.id)}
            title={t('remove')}
            style={{ padding: '7px 9px' }}
          >
            <Trash2 size={15} />
          </button>
        </div>
      </div>

      {/* Quick live summary badges */}
      <div className="row-gap" style={{ marginTop: 10 }}>
        <span className={`badge ${item.colorMode === 'color' ? 'badge-color' : 'badge-bw'}`}>
          {item.colorMode === 'color' ? t('color') : t('bw')}
        </span>
        <span className={`badge ${item.sides === 'duplex' ? 'badge-duplex' : 'badge-single'}`}>
          {item.sides === 'duplex' ? t('duplex') : t('singleSide')}
        </span>
        <span className="badge badge-size">{item.paperSize}</span>
        <span className="badge badge-qty">× {item.copies}</span>
        {item.binding !== 'none' && (
          <span className="badge badge-binding">
            {item.binding === 'spiral' ? t('bindingSpiral') : t('bindingStaple')}
          </span>
        )}
      </div>

      {/* Controls grid */}
      <div className="options-grid">
        {/* Color vs B&W */}
        <div className="field">
          <span className="field-label">{t('colorMode')}</span>
          <div className="seg-group">
            <button
              type="button"
              className={`seg-btn ${item.colorMode === 'bw' ? 'active' : ''}`}
              onClick={() => update({ colorMode: 'bw' })}
            >
              <Contrast size={14} />
              <span>{t('bw')}</span>
            </button>
            <button
              type="button"
              className={`seg-btn ${item.colorMode === 'color' ? 'active-color' : ''}`}
              onClick={() => update({ colorMode: 'color' })}
            >
              <Palette size={14} />
              <span>{t('color')}</span>
            </button>
          </div>
        </div>

        {/* Single vs Back-to-Back */}
        <div className="field">
          <span className="field-label">{t('sides')}</span>
          <div className="seg-group">
            <button
              type="button"
              className={`seg-btn ${item.sides === 'single' ? 'active' : ''}`}
              onClick={() => update({ sides: 'single' })}
            >
              <File size={14} />
              <span>{t('singleSide')}</span>
            </button>
            <button
              type="button"
              className={`seg-btn ${item.sides === 'duplex' ? 'active-duplex' : ''}`}
              onClick={() => update({ sides: 'duplex' })}
            >
              <BookOpen size={14} />
              <span>{t('duplex')}</span>
            </button>
          </div>
        </div>

        {/* Copies Stepper */}
        <div className="field">
          <span className="field-label">{t('copies')}</span>
          <div className="stepper">
            <button
              type="button"
              onClick={() => update({ copies: Math.max(1, (Number(item.copies) || 1) - 1) })}
              aria-label="Decrease copies"
            >
              −
            </button>
            <input
              type="number"
              min={1}
              max={500}
              value={item.copies}
              onChange={(e) => {
                const v = Math.max(1, Math.min(500, parseInt(e.target.value, 10) || 1));
                update({ copies: v });
              }}
            />
            <button
              type="button"
              onClick={() => update({ copies: Math.min(500, (Number(item.copies) || 1) + 1) })}
              aria-label="Increase copies"
            >
              +
            </button>
          </div>
        </div>

        {/* Paper Size */}
        <div className="field">
          <span className="field-label">{t('paperSize')}</span>
          <select
            className="select"
            value={item.paperSize}
            onChange={(e) => update({ paperSize: e.target.value })}
          >
            {Object.entries(PAPER_LABELS).map(([val, label]) => (
              <option key={val} value={val}>
                {label}
              </option>
            ))}
          </select>
        </div>

        {/* Doc Pages & Page Range */}
        <div className="field">
          <span className="field-label">{t('totalPagesLabel')}</span>
          <div className="stepper">
            <button
              type="button"
              onClick={() => update({ totalPages: Math.max(1, (Number(item.totalPages) || 1) - 1) })}
              aria-label="Decrease pages"
            >
              −
            </button>
            <input
              type="number"
              min={1}
              max={1000}
              value={item.totalPages}
              onChange={(e) => {
                const v = Math.max(1, Math.min(1000, parseInt(e.target.value, 10) || 1));
                update({ totalPages: v });
              }}
            />
            <button
              type="button"
              onClick={() => update({ totalPages: Math.min(1000, (Number(item.totalPages) || 1) + 1) })}
              aria-label="Increase pages"
            >
              +
            </button>
          </div>
        </div>

        {/* Page Range */}
        <div className="field">
          <span className="field-label">{t('pageRange')}</span>
          <div className="seg-group">
            <button
              type="button"
              className={`seg-btn ${item.pageRangeMode === 'all' ? 'active' : ''}`}
              onClick={() => update({ pageRangeMode: 'all', pageRange: '' })}
            >
              {t('allPages')}
            </button>
            <button
              type="button"
              className={`seg-btn ${item.pageRangeMode === 'custom' ? 'active' : ''}`}
              onClick={() => update({ pageRangeMode: 'custom' })}
            >
              {t('customRange')}
            </button>
          </div>
          {item.pageRangeMode === 'custom' && (
            <>
              <input
                type="text"
                className={`input ${!calc.rangeValid ? 'input-error' : ''}`}
                style={{ marginTop: 6 }}
                value={item.pageRange}
                onChange={(e) => update({ pageRange: e.target.value })}
                placeholder={t('pageRangePlaceholder')}
              />
              {!calc.rangeValid && <span className="error-text">{calc.rangeError}</span>}
            </>
          )}
        </div>

        {/* Finishing / Binding */}
        <div className="field">
          <span className="field-label">{t('binding')}</span>
          <div className="seg-group seg-group-3">
            <button
              type="button"
              className={`seg-btn ${item.binding === 'none' ? 'active' : ''}`}
              onClick={() => update({ binding: 'none' })}
            >
              {t('bindingNone')}
            </button>
            <button
              type="button"
              className={`seg-btn ${item.binding === 'staple' ? 'active' : ''}`}
              onClick={() => update({ binding: 'staple' })}
            >
              {t('bindingStaple')}
            </button>
            <button
              type="button"
              className={`seg-btn ${item.binding === 'spiral' ? 'active' : ''}`}
              onClick={() => update({ binding: 'spiral' })}
            >
              {t('bindingSpiral')}
            </button>
          </div>
        </div>

        {/* Orientation */}
        <div className="field">
          <span className="field-label">{t('orientation')}</span>
          <div className="seg-group">
            <button
              type="button"
              className={`seg-btn ${item.orientation === 'portrait' ? 'active' : ''}`}
              onClick={() => update({ orientation: 'portrait' })}
            >
              {t('portrait')}
            </button>
            <button
              type="button"
              className={`seg-btn ${item.orientation === 'landscape' ? 'active' : ''}`}
              onClick={() => update({ orientation: 'landscape' })}
            >
              {t('landscape')}
            </button>
          </div>
        </div>
      </div>

      {/* Per-file note */}
      <div className="field" style={{ marginTop: 12 }}>
        <span className="field-label">{t('docNote')}</span>
        <input
          type="text"
          className="input"
          value={item.note}
          onChange={(e) => update({ note: e.target.value })}
          placeholder={t('docNotePlaceholder')}
        />
      </div>
    </div>
  );
}
