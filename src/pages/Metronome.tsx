import { IconMetronome } from '../components/Icons';

export function Metronome() {
  return (
    <div className="page page--narrow">
      <div className="page-head">
        <h1 className="page-title">節拍器</h1>
      </div>
      <div className="card coming">
        <IconMetronome size={30} style={{ color: 'var(--link)' }} />
        <h2>下一個版本加入</h2>
        <p>
          獨立節拍器（拍號、速度、重音、細分拍、音色、點擊測速、漸進加速）會在第二階段完成；琴譜裡的節拍器會跟著曲子的速度和拍號，在第三階段加入。
        </p>
      </div>
    </div>
  );
}
