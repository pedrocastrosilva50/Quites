// Aplica o tema escolhido antes de desenhar a tela, para não piscar.
try { var t = localStorage.getItem('quites-tema'); if (t === 'claro' || t === 'escuro') document.documentElement.dataset.tema = t; } catch (e) {}
