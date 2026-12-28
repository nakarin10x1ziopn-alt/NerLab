/*
 * NetLab - สีเข้ม/สีสว่าง  โหลดใน <head> ก่อนวาดหน้า จะได้ไม่กะพริบเป็นอีกสี
 * จำไว้ใน localStorage (netlab.theme) ใช้ร่วมกันทั้งหน้าผู้เรียนและหน้าผู้สอน
 * เมื่อเปลี่ยนสีจะส่งเหตุการณ์ netlab-theme ให้ app.js วาดโน้ตใหม่
 */
(() => {
  'use strict';

  const KEY = 'netlab.theme';
  const root = document.documentElement;

  function apply(light) {
    root.classList.toggle('light', light);
    const button = document.getElementById('btn-theme');
    if (button) {
      const label = light ? 'เปลี่ยนเป็นสีเข้ม' : 'เปลี่ยนเป็นสีสว่าง';
      button.title = label;
      button.setAttribute('aria-label', label);
    }
    document.dispatchEvent(new Event('netlab-theme'));
  }

  let saved = null;
  try {
    saved = localStorage.getItem(KEY);
  } catch (err) {
    console.warn('อ่านสีที่เลือกไว้ไม่ได้', err);
  }
  apply(saved === 'light');

  document.addEventListener('DOMContentLoaded', () => {
    apply(root.classList.contains('light'));
    document.getElementById('btn-theme').addEventListener('click', () => {
      const light = !root.classList.contains('light');
      apply(light);
      try {
        localStorage.setItem(KEY, light ? 'light' : 'dark');
      } catch (err) {
        console.warn('จำสีที่เลือกไม่ได้', err);
      }
    });
  });
  // เปลี่ยนสีในแท็บอื่นของเบราว์เซอร์ แท็บนี้เปลี่ยนตาม
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) apply(e.newValue === 'light');
  });
})();
