// شبكة أمان لمنع انهيار البوت بسبب أي خطأ غير متوقع
process.on('uncaughtException', (err) => {
    console.error('🔥 Uncaught Exception:', err.message);
    console.error(err.stack);
});

process.on('unhandledRejection', (reason, promise) => {
    console.error('🔥 Unhandled Rejection at:', promise, 'reason:', reason);
});

// تشغيل البوت
require('./telegram');
