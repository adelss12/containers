/* ==========================================================================
   تطبيق إدارة الحاويات - منطق عمل التطبيق وقاعدة البيانات المحلية (أوفلاين)
   ========================================================================== */

// أسماء المخازن لقاعدة البيانات IndexedDB
const DB_NAME = 'ContainersDB';
const DB_VERSION = 1;
const STORE_CONTAINERS = 'containers';
const STORE_EMPLOYEES = 'employees';

// حسابات الدخول المحلية. هذه حماية مناسبة لبرنامج محلي وليست نظام صلاحيات شبكيًا.
const AUTH_USERS = Object.freeze({
    admin: '1234',
    user: '1234'
});
const AUTH_SESSION_KEY = 'containers.auth.session';
const ADMIN_ONLY_TABS = new Set(['new-container', 'backup']);

let db = null;
let currentTab = 'dashboard';
let importedEmployees = []; // لتخزين الموظفين في الذاكرة الحية للبحث السريع
let tempExcelData = null; // لتخزين مؤقت لبيانات الإكسيل المرفوعة للمطابقة التفاعلية
let isEditMode = false; // لتحديد وضع تعديل حاوية موجودة أو إضافة جديدة لـمنع التكرار

// الساحات الافتراضية
const DEFAULT_YARDS = ["مخزن1", "مخزن2", "مخزن3"];

// عند بدء تحميل الصفحة
document.addEventListener('DOMContentLoaded', async () => {
    setupAuthentication();
    restoreAuthenticationState();

    await initDB();
    await loadEmployeesInMemory();
    setupNavigation();
    setupHijriDatePickers();
    setupEmployeeCombobox();
    setupExcelImport();
    setupFormSubmission();
    setupSearchAndFilters();
    setupReportControls();
    setupBackupRestore();
    setupEmployeeDetailsNavigation();
    setupContainerDetailsModal();
    updateDashboardStats();
    
    // إظهار التبويب الرئيسي الافتراضي
    switchTab('dashboard');
    
    // تحديث التوقيت الهجري الحالي في الهيدر
    updateHeaderDate();
    
    // تعيين التواريخ واليوم الافتراضية
    initializeDefaultDates();
});

// تعيين تاريخ اليوم واليوم الحاليين كقيم افتراضية للنموذج الهجري
function initializeDefaultDates() {
    const arrivalDateInput = document.getElementById('arrival_date');
    const arrivalDayInput = document.getElementById('arrival_day');
    const entryDateInput = document.getElementById('entry_date');
    const entryDayInput = document.getElementById('entry_day');
    
    // إعادة تعيين وضع التعديل وقراءة حقل رقم الحاوية عند التهيئة
    const containerNumInput = document.getElementById('container_number');
    if (containerNumInput) {
        containerNumInput.readOnly = false;
    }
    isEditMode = false;
    
    const submitBtn = document.querySelector('#container-form button[type="submit"]');
    if (submitBtn) {
        submitBtn.textContent = 'حفظ وتأكيد السجل المحلي';
    }
    
    if (arrivalDateInput && entryDateInput) {
        const today = new Date();
        const hijri = gregorianToHijri(today);
        const dayName = getArabicDayOfWeek(today);
        
        arrivalDateInput.value = hijri.formatted;
        arrivalDayInput.value = dayName;
        entryDateInput.value = hijri.formatted;
        entryDayInput.value = dayName;
    }
}

window.cancelContainerEdit = function() {
    const form = document.getElementById('container-form');
    if (form) form.reset();

    initializeDefaultDates();
    switchTab('registry');
};

/* ==========================================================================
   1. إدارة قاعدة البيانات المحلية (IndexedDB Manager)
   ========================================================================== */

function initDB() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onerror = (event) => {
            showToast('فشل فتح قاعدة البيانات المحلية', 'error');
            reject(event.target.error);
        };

        request.onsuccess = (event) => {
            db = event.target.result;
            resolve(db);
        };

        request.onupgradeneeded = (event) => {
            const dbInstance = event.target.result;
            
            // مخزن الحاويات: المفتاح الأساسي هو رقم الحاوية الفريد
            if (!dbInstance.objectStoreNames.contains(STORE_CONTAINERS)) {
                dbInstance.createObjectStore(STORE_CONTAINERS, { keyPath: 'containerNum' });
            }
            
            // مخزن الموظفين: معرّف تلقائي
            if (!dbInstance.objectStoreNames.contains(STORE_EMPLOYEES)) {
                dbInstance.createObjectStore(STORE_EMPLOYEES, { keyPath: 'id', autoIncrement: true });
            }
        };
    });
}

// استرجاع سجلات من مخزن معين
function getAllRecords(storeName) {
    return new Promise((resolve, reject) => {
        const transaction = db.transaction(storeName, 'readonly');
        const store = transaction.objectStore(storeName);
        const request = store.getAll();

        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

// حفظ أو تحديث سجل
function saveRecord(storeName, record) {
    return new Promise((resolve, reject) => {
        const transaction = db.transaction(storeName, 'readwrite');
        const store = transaction.objectStore(storeName);
        const request = store.put(record);

        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

// حذف سجل
function deleteRecord(storeName, key) {
    return new Promise((resolve, reject) => {
        const transaction = db.transaction(storeName, 'readwrite');
        const store = transaction.objectStore(storeName);
        const request = store.delete(key);

        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
    });
}

// مسح مخزن بالكامل
function clearStore(storeName) {
    return new Promise((resolve, reject) => {
        const transaction = db.transaction(storeName, 'readwrite');
        const store = transaction.objectStore(storeName);
        const request = store.clear();

        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
    });
}

// تحميل الموظفين في الذاكرة لتسهيل قائمة الاختيار الذكي
async function loadEmployeesInMemory() {
    try {
        importedEmployees = await getAllRecords(STORE_EMPLOYEES);
        renderEmployeesTable();
    } catch (err) {
        console.error('Error loading employees:', err);
    }
}

/* ==========================================================================
   2. محرك التواريخ الهجرية الرقمية (أم القرى)
   ========================================================================== */

// تحديث التوقيت الحالي بالهجري في الهيدر
function updateHeaderDate() {
    const today = new Date();
    const hijri = gregorianToHijri(today);
    const dayName = getArabicDayOfWeek(today);
    document.getElementById('current-date-text').textContent = `${dayName}، ${hijri.formatted}`;
}

// تحويل ميلادي إلى هجري (أم القرى رقمي)
function gregorianToHijri(date) {
    if (!date || isNaN(date.getTime())) return { year: 1447, month: 12, day: 1, formatted: '1447/12/01' };
    
    // استخدام Intl.DateTimeFormat لدعم تقويم أم القرى بشكل محلي 100%
    const formatter = new Intl.DateTimeFormat('en-US-u-ca-islamic-umalqura', {
        year: 'numeric',
        month: 'numeric',
        day: 'numeric'
    });
    
    const parts = formatter.formatToParts(date);
    const partMap = {};
    parts.forEach(p => partMap[p.type] = p.value);
    
    const year = parseInt(partMap.year);
    const month = parseInt(partMap.month);
    const day = parseInt(partMap.day);
    
    const formatted = `${year}/${String(month).padStart(2, '0')}/${String(day).padStart(2, '0')}`;
    
    return { year, month, day, formatted };
}

// تحويل هجري إلى ميلادي (عن طريق البحث الثنائي الموجه لتجنب أي مكتبات خارجية)
function hijriToGregorian(hYear, hMonth, hDay) {
    // التقدير التقريبي للأيام بناءً على سنة 1400 هـ
    const daysSince1400 = ((hYear - 1400) * 354.367) + ((hMonth - 1) * 29.53) + (hDay - 1);
    const estDate = new Date(1979, 10, 20); // 1400/01/01 هـ تقريباً
    estDate.setDate(estDate.getDate() + Math.round(daysSince1400));
    
    let bestDate = new Date(estDate);
    let minDiff = Infinity;
    
    // مسح المدى المجاور لـ 15 يوماً للأمام والخلف لتحديد المطابقة التامة لتقويم أم القرى
    for (let offset = -15; offset <= 15; offset++) {
        const testDate = new Date(estDate);
        testDate.setDate(testDate.getDate() + offset);
        const h = gregorianToHijri(testDate);
        if (h.year === hYear && h.month === hMonth && h.day === hDay) {
            return testDate;
        }
        const diff = Math.abs((h.year - hYear) * 365 + (h.month - hMonth) * 30 + (h.day - hDay));
        if (diff < minDiff) {
            minDiff = diff;
            bestDate = new Date(testDate);
        }
    }
    return bestDate;
}

// الحصول على اليوم بالعربية
function getArabicDayOfWeek(date) {
    return new Intl.DateTimeFormat('ar-SA', { weekday: 'long' }).format(date);
}

// الحصول على اسم اليوم من تاريخ هجري
function getDayNameFromHijriStr(hijriStr) {
    if (!hijriStr) return '';
    const parts = hijriStr.split('/');
    if (parts.length !== 3) return '';
    const gDate = hijriToGregorian(parseInt(parts[0]), parseInt(parts[1]), parseInt(parts[2]));
    return getArabicDayOfWeek(gDate);
}

// التحقق من صيغة التاريخ الهجري
function isValidHijriDate(str) {
    const regex = /^\d{4}\/\d{2}\/\d{2}$/;
    if (!regex.test(str)) return false;
    const parts = str.split('/').map(Number);
    if (parts[1] < 1 || parts[1] > 12) return false;
    if (parts[2] < 1 || parts[2] > 30) return false;
    return true;
}

/* ==========================================================================
   3. عنصر منتقي التاريخ الهجري المخصص (Custom Hijri Date Picker)
   ========================================================================== */

function setupHijriDatePickers() {
    const inputs = document.querySelectorAll('.hijri-datepicker');
    
    inputs.forEach(input => {
        // إنشاء حاوية وقائمة منسدلة لكل منتقي
        const container = input.parentElement;
        const pickerDropdown = document.createElement('div');
        pickerDropdown.className = 'hijri-picker-dropdown';
        
        // بناء خيارات التحديد المسبق (السنة والشهر)
        const selectorsDiv = document.createElement('div');
        selectorsDiv.className = 'hijri-picker-selectors';
        
        const yearSelect = document.createElement('select');
        const currentHijriYear = gregorianToHijri(new Date()).year;
        for (let y = currentHijriYear - 5; y <= currentHijriYear + 10; y++) {
            const opt = document.createElement('option');
            opt.value = y;
            opt.textContent = `${y} هـ`;
            if (y === currentHijriYear) opt.selected = true;
            yearSelect.appendChild(opt);
        }
        
        const monthSelect = document.createElement('select');
        for (let m = 1; m <= 12; m++) {
            const opt = document.createElement('option');
            opt.value = m;
            opt.textContent = `شهر ${m}`;
            if (m === 1) opt.selected = true;
            monthSelect.appendChild(opt);
        }
        
        selectorsDiv.appendChild(yearSelect);
        selectorsDiv.appendChild(monthSelect);
        pickerDropdown.appendChild(selectorsDiv);
        
        // شبكة الأيام (1 إلى 30)
        const daysGrid = document.createElement('div');
        daysGrid.className = 'hijri-days-grid';
        pickerDropdown.appendChild(daysGrid);
        
        container.appendChild(pickerDropdown);
        
        // منع إغلاق منتقي التاريخ عند النقر داخل صندوق الخيارات
        pickerDropdown.addEventListener('click', (e) => {
            e.stopPropagation();
        });
        
        // وظيفة ملء شبكة الأيام ديناميكياً
        const populateDays = () => {
            daysGrid.innerHTML = '';
            const selectedYear = parseInt(yearSelect.value);
            const selectedMonth = parseInt(monthSelect.value);
            
            // شبكة الأيام الرقمية من 1 إلى 30
            for (let day = 1; day <= 30; day++) {
                const dayBtn = document.createElement('button');
                dayBtn.type = 'button';
                dayBtn.className = 'hijri-day-btn';
                dayBtn.textContent = day;
                
                dayBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const formattedDate = `${selectedYear}/${String(selectedMonth).padStart(2, '0')}/${String(day).padStart(2, '0')}`;
                    input.value = formattedDate;
                    
                    // حساب اليوم المقابل وتعبئة خانة اليوم تلقائياً
                    const assocDayInputId = input.dataset.dayInput;
                    if (assocDayInputId) {
                        const dayName = getDayNameFromHijriStr(formattedDate);
                        document.getElementById(assocDayInputId).value = dayName;
                    }
                    
                    pickerDropdown.style.display = 'none';
                    // تشغيل التحقق يدويًا
                    input.dispatchEvent(new Event('input'));
                });
                
                daysGrid.appendChild(dayBtn);
            }
        };
        
        // استماع الأحداث للفتح والتغيير
        input.addEventListener('click', (e) => {
            e.stopPropagation();
            // إغلاق أي قوائم مفتوحة أخرى أولاً
            closeAllDropdowns();
            
            // تهيئة القيم الحالية في المنتقي بناءً على المدخل إن وجد
            if (input.value && isValidHijriDate(input.value)) {
                const parts = input.value.split('/').map(Number);
                yearSelect.value = parts[0];
                monthSelect.value = parts[1];
            }
            
            populateDays();
            pickerDropdown.style.display = 'flex';
        });
        
        yearSelect.addEventListener('change', populateDays);
        monthSelect.addEventListener('change', populateDays);
    });
    
    // إغلاق القوائم عند النقر في أي مكان آخر
    document.addEventListener('click', () => {
        closeAllDropdowns();
    });
}

function closeAllDropdowns() {
    document.querySelectorAll('.hijri-picker-dropdown').forEach(d => d.style.display = 'none');
    document.querySelectorAll('.employee-dropdown-list').forEach(d => d.style.display = 'none');
}

/* ==========================================================================
   4. قائمة البحث الذكية للموظفين (Employee Combobox)
   ========================================================================== */

function setupEmployeeCombobox() {
    const input = document.getElementById('receiving_employee');
    const list = document.getElementById('employee-options-list');
    
    input.addEventListener('click', (e) => {
        e.stopPropagation();
        closeAllDropdowns();
        renderEmployeeOptions(input.value);
    });
    
    input.addEventListener('input', () => {
        renderEmployeeOptions(input.value);
    });
    
    function renderEmployeeOptions(filterText = '') {
        list.innerHTML = '';
        const searchVal = filterText.trim().toLowerCase();
        
        if (importedEmployees.length === 0) {
            const emptyOpt = document.createElement('div');
            emptyOpt.className = 'employee-option';
            emptyOpt.style.color = 'var(--danger)';
            emptyOpt.textContent = 'لا يوجد موظفون، يرجى استيرادهم من تبويب الموظفين أولاً';
            list.appendChild(emptyOpt);
            list.style.display = 'block';
            return;
        }
        
        const filtered = importedEmployees.filter(emp => {
            return emp.name.toLowerCase().includes(searchVal) || 
                   emp.department.toLowerCase().includes(searchVal) || 
                   emp.rank.toLowerCase().includes(searchVal);
        });
        
        if (filtered.length === 0) {
            const noOpt = document.createElement('div');
            noOpt.className = 'employee-option';
            noOpt.textContent = 'لا توجد نتائج مطابقة';
            list.appendChild(noOpt);
        } else {
            filtered.slice(0, 10).forEach(emp => { // عرض أول 10 مطابقات لتسريع الواجهة
                const option = document.createElement('div');
                option.className = 'employee-option';
                option.innerHTML = `
                    <span>${emp.name} - ${emp.rank}</span>
                    <span class="emp-dept">${emp.department}</span>
                `;
                
                option.addEventListener('click', (e) => {
                    e.stopPropagation();
                    input.value = `${emp.name} (${emp.department})`;
                    list.style.display = 'none';
                });
                
                list.appendChild(option);
            });
        }
        list.style.display = 'block';
    }
}

/* ==========================================================================
   5. استيراد الموظفين من ملف Excel وتصدير النموذج
   ========================================================================== */

function setupExcelImport() {
    const importZone = document.getElementById('excel-import-zone');
    const fileInput = document.getElementById('excel-file-input');
    const downloadSampleBtn = document.getElementById('download-sample-excel-btn');
    
    const mappingModal = document.getElementById('excel-mapping-modal');
    const confirmMappingBtn = document.getElementById('confirm-mapping-btn');
    
    const mapNameSelect = document.getElementById('map-name-select');
    const mapRankSelect = document.getElementById('map-rank-select');
    const mapDeptSelect = document.getElementById('map-dept-select');
    
    // النقر على منطقة الاستيراد لفتح تصفح الملفات
    importZone.addEventListener('click', () => {
        fileInput.click();
    });
    
    // سحب الملف وإفلاته
    importZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        importZone.classList.add('dragover');
    });
    
    importZone.addEventListener('dragleave', () => {
        importZone.classList.remove('dragover');
    });
    
    importZone.addEventListener('drop', (e) => {
        e.preventDefault();
        importZone.classList.remove('dragover');
        const files = e.dataTransfer.files;
        if (files.length > 0) {
            handleExcelFile(files[0]);
        }
    });
    
    fileInput.addEventListener('change', (e) => {
        if (e.target.files.length > 0) {
            handleExcelFile(e.target.files[0]);
        }
    });
    
    // معالجة ملف الإكسيل باستخدام مكتبة SheetJS محلياً بالكامل
    function handleExcelFile(file) {
        if (!file.name.endsWith('.xlsx') && !file.name.endsWith('.xls')) {
            showToast('الرجاء إدخال ملف Excel صحيح بصيغة .xlsx أو .xls', 'error');
            return;
        }
        
        const reader = new FileReader();
        reader.onload = async (e) => {
            try {
                const data = new Uint8Array(e.target.result);
                // قراءة المصنف بالكامل أوفلاين
                const workbook = XLSX.read(data, { type: 'array' });
                const firstSheetName = workbook.SheetNames[0];
                const worksheet = workbook.Sheets[firstSheetName];
                
                // تحويل لـ JSON
                const jsonData = XLSX.utils.sheet_to_json(worksheet, { header: 1 });
                
                if (jsonData.length < 2) {
                    showToast('الملف فارغ أو يحتوي فقط على العناوين الرئيسيّة', 'warning');
                    return;
                }
                
                // حفظ البيانات مؤقتًا للمطابقة التفاعلية
                tempExcelData = jsonData;
                
                // استخراج رؤوس الأعمدة الفريدة
                const headers = jsonData[0].map((h, index) => ({ name: h ? String(h).trim() : `العمود ${index + 1}`, index }));
                
                // تعبئة قوائم الاختيار في نافذة المطابقة
                mapNameSelect.innerHTML = '<option value="" disabled selected>-- اختر العمود المقابل للاسم --</option>';
                mapRankSelect.innerHTML = '<option value="">-- تخطي هذا الحقل (غير محدد) --</option>';
                mapDeptSelect.innerHTML = '<option value="">-- تخطي هذا الحقل (غير محدد) --</option>';
                
                headers.forEach(h => {
                    const optName = document.createElement('option');
                    optName.value = h.index;
                    optName.textContent = h.name;
                    mapNameSelect.appendChild(optName);
                    
                    const optRank = document.createElement('option');
                    optRank.value = h.index;
                    optRank.textContent = h.name;
                    mapRankSelect.appendChild(optRank);
                    
                    const optDept = document.createElement('option');
                    optDept.value = h.index;
                    optDept.textContent = h.name;
                    mapDeptSelect.appendChild(optDept);
                });
                
                // ذكاء اصطناعي محلي مبسط لمطابقة الأسماء تلقائياً وتوفير وقت المستخدم
                headers.forEach(h => {
                    const lowercaseName = h.name.toLowerCase();
                    if (lowercaseName.includes('الاسم') || lowercaseName.includes('اسم') || lowercaseName.includes('name')) {
                        mapNameSelect.value = h.index;
                    }
                    if (lowercaseName.includes('مرتبة') || lowercaseName.includes('المرتبة') || lowercaseName.includes('درجة') || lowercaseName.includes('rank') || lowercaseName.includes('grade')) {
                        mapRankSelect.value = h.index;
                    }
                    if (lowercaseName.includes('قسم') || lowercaseName.includes('القسم') || lowercaseName.includes('إدارة') || lowercaseName.includes('dept') || lowercaseName.includes('department')) {
                        mapDeptSelect.value = h.index;
                    }
                });
                
                // إظهار نافذة المطابقة التفاعلية
                mappingModal.classList.add('active');
                
            } catch (err) {
                console.error(err);
                showToast('حدث خطأ أثناء تحليل ملف الإكسيل، يرجى التأكد من سلامة الملف', 'error');
            }
        };
        reader.readAsArrayBuffer(file);
        // تصفير مدخل الملف ليسمح بإعادة اختيار نفس الملف إذا لزم الأمر
        fileInput.value = '';
    }
    
    // عند تأكيد مطابقة الأعمدة واستيراد البيانات فعلياً
    confirmMappingBtn.addEventListener('click', async () => {
        const nameIdx = mapNameSelect.value;
        const rankIdx = mapRankSelect.value;
        const deptIdx = mapDeptSelect.value;
        
        if (nameIdx === '') {
            showToast('حقل الاسم مطلوب لتأكيد الاستيراد والمطابقة!', 'error');
            return;
        }
        
        if (!tempExcelData) {
            showToast('حدث خطأ! لم يتم العثور على بيانات الإكسيل المرفوعة', 'error');
            return;
        }
        
        try {
            // مسح الموظفين الحاليين واستبدالهم بالجدد
            await clearStore(STORE_EMPLOYEES);
            
            let successCount = 0;
            const nameColIndex = parseInt(nameIdx);
            
            for (let i = 1; i < tempExcelData.length; i++) {
                const row = tempExcelData[i];
                if (row && row[nameColIndex]) {
                    const employee = {
                        name: String(row[nameColIndex]).trim(),
                        rank: rankIdx !== '' ? (row[parseInt(rankIdx)] ? String(row[parseInt(rankIdx)]).trim() : 'غير محدد') : 'غير محدد',
                        department: deptIdx !== '' ? (row[parseInt(deptIdx)] ? String(row[parseInt(deptIdx)]).trim() : 'غير محدد') : 'غير محدد'
                    };
                    await saveRecord(STORE_EMPLOYEES, employee);
                    successCount++;
                }
            }
            
            // إغلاق المودال وتحديث الواجهات
            mappingModal.classList.remove('active');
            tempExcelData = null;
            
            await loadEmployeesInMemory();
            showToast(`تم مطابقة واستيراد ${successCount} موظف بنجاح وحفظهم محليًا!`, 'success');
            updateDashboardStats();
            
        } catch (err) {
            console.error(err);
            showToast('فشل حفظ الموظفين في قاعدة البيانات بعد المطابقة', 'error');
        }
    });
    
    // تصدير وتحميل ملف Excel تجريبي فارغ ومجهز
    downloadSampleBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        try {
            // تحضير البيانات
            const data = [
                ["الاسم", "المرتبة", "القسم"],
                ["محمد بن ناصر العتيبي", "السادسة", "مخزن2"],
                ["عبدالله خالد القحطاني", "السابعة", "مخزن1"],
                ["علي حسين الشهراني", "الخامسة", "مخزن3"],
                ["صالح فهد الحربي", "الثامنة", "مخزن1"]
            ];
            
            const ws = XLSX.utils.aoa_to_sheet(data);
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, "الموظفون");
            
            // حفظ وتحميل الملف أوفلاين بالكامل
            XLSX.writeFile(wb, "نموذج_استيراد_الموظفين.xlsx");
            showToast('تم تحميل نموذج استيراد الموظفين، افتحه للتعديل عليه!', 'success');
        } catch (err) {
            console.error(err);
            showToast('فشل إنشاء وتنزيل النموذج التجريبي', 'error');
        }
    });
}

function renderEmployeesTable() {
    const tbody = document.getElementById('employees-table-body');
    tbody.innerHTML = '';
    
    if (importedEmployees.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="3" class="text-center" style="color: var(--text-muted); padding: 40px;">
                    لا يوجد موظفون مسجلون حالياً. يرجى استيراد الموظفين من ملف Excel.
                </td>
            </tr>
        `;
        document.getElementById('total-employees-count').textContent = '0';
        return;
    }
    
    document.getElementById('total-employees-count').textContent = importedEmployees.length;
    
    importedEmployees.forEach(emp => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><strong>${emp.name}</strong></td>
            <td>${emp.rank}</td>
            <td><span class="badge badge-location">${emp.department}</span></td>
        `;
        tbody.appendChild(tr);
    });
}

// فتح صفحة الموظفين من بطاقة الصفحة الرئيسية وإغلاق تفاصيل الموظف
function setupEmployeeDetailsNavigation() {
    const employeesCard = document.getElementById('dashboard-employees-card');
    const openEmployeesPage = () => switchTab('employees');

    if (employeesCard) {
        employeesCard.addEventListener('click', openEmployeesPage);
        employeesCard.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                openEmployeesPage();
            }
        });
    }

    const closeDetailsBtn = document.getElementById('close-employee-containers-btn');
    if (closeDetailsBtn) {
        closeDetailsBtn.addEventListener('click', () => {
            const detailsCard = document.getElementById('employee-containers-card');
            if (detailsCard) detailsCard.style.display = 'none';
        });
    }
}

function normalizeEmployeeName(value) {
    return String(value || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
}

async function renderEmployeesDirectory(containers = null) {
    const tbody = document.getElementById('employees-directory-body');
    const countElement = document.getElementById('employees-directory-count');
    if (!tbody || !countElement) return;

    const allContainers = containers || await getAllRecords(STORE_CONTAINERS);
    tbody.innerHTML = '';
    countElement.textContent = importedEmployees.length;

    if (importedEmployees.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="4" class="text-center" style="color: var(--text-muted); padding: 32px;">
                    لا يوجد موظفون مسجلون حالياً.
                </td>
            </tr>
        `;
        return;
    }

    importedEmployees.forEach(employee => {
        const employeeContainers = allContainers.filter(container =>
            normalizeEmployeeName(container.receivingEmployee) === employee.name.trim()
        );
        const row = document.createElement('tr');

        const nameCell = document.createElement('td');
        const nameButton = document.createElement('button');
        nameButton.type = 'button';
        nameButton.textContent = employee.name;
        nameButton.style.cssText = 'background:none;border:0;color:var(--secondary);font:inherit;font-weight:bold;cursor:pointer;text-decoration:underline;text-underline-offset:4px;padding:4px;';
        nameButton.addEventListener('click', () => showEmployeeContainers(employee, employeeContainers));
        nameCell.appendChild(nameButton);

        const rankCell = document.createElement('td');
        rankCell.textContent = employee.rank || 'غير محدد';
        const departmentCell = document.createElement('td');
        departmentCell.textContent = employee.department || 'غير محدد';
        const containersCell = document.createElement('td');
        containersCell.textContent = employeeContainers.length;

        row.append(nameCell, rankCell, departmentCell, containersCell);
        tbody.appendChild(row);
    });
}

function showEmployeeContainers(employee, containers) {
    const detailsCard = document.getElementById('employee-containers-card');
    const title = document.getElementById('employee-containers-title');
    const subtitle = document.getElementById('employee-containers-subtitle');
    const tbody = document.getElementById('employee-containers-body');
    if (!detailsCard || !title || !subtitle || !tbody) return;

    title.textContent = `الحاويات المسجلة باسم: ${employee.name}`;
    subtitle.textContent = `${employee.rank || 'غير محدد'} — ${employee.department || 'غير محدد'} — إجمالي الحاويات: ${containers.length}`;
    tbody.innerHTML = '';

    if (containers.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="4" class="text-center" style="color: var(--text-muted); padding: 30px;">
                    لا توجد حاويات مسجلة باسم هذا الموظف حالياً.
                </td>
            </tr>
        `;
    } else {
        containers.forEach(container => {
            const row = document.createElement('tr');
            [
                container.containerNum,
                container.destination,
                container.storageLocation,
                container.entryDate
            ].forEach(value => {
                const cell = document.createElement('td');
                cell.textContent = value || '—';
                row.appendChild(cell);
            });
            tbody.appendChild(row);
        });
    }

    detailsCard.style.display = 'block';
    detailsCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ==========================================================================
   6. لوجيك تسجيل وإضافة الحاويات مع التحقق من الصيغ
   ========================================================================== */

function setupFormSubmission() {
    const form = document.getElementById('container-form');
    const containerNumInput = document.getElementById('container_number');
    const containerNumHelper = document.getElementById('container-num-helper');
    
    // التحقق الفوري والصارم أثناء الكتابة من صيغة رقم الحاوية (حروف إنجليزية تليها أرقام)
    containerNumInput.addEventListener('input', () => {
        const val = containerNumInput.value.trim().toUpperCase();
        containerNumInput.value = val; // التحويل التلقائي لأحرف إنجليزية كبيرة
        
        if (!val) {
            containerNumHelper.textContent = 'صيغة الرقم المطلوبة: أحرف إنجليزية تليها أرقام (مثال: MSCU123456)';
            containerNumHelper.className = 'input-helper';
            return;
        }
        
        // التحقق من أن القيمة تبدأ بأحرف إنجليزية متبوعة مباشرة بأرقام فقط
        const formatRegex = /^[A-Z]+[0-9]+$/;
        
        if (formatRegex.test(val)) {
            containerNumHelper.textContent = 'صيغة صحيحة! ✓';
            containerNumHelper.className = 'input-helper success';
        } else {
            containerNumHelper.textContent = 'صيغة خاطئة! يجب أن يبدأ بأحرف إنجليزية تليها أرقام (بدون مسافات أو رموز).';
            containerNumHelper.className = 'input-helper error';
        }
    });
    
    form.addEventListener('submit', async (e) => {
        e.preventDefault();

        if (!requireAdmin('إضافة الحاويات وتعديلها')) return;
        
        const containerNum = containerNumInput.value.trim().toUpperCase();
        
        // منع تكرار رقم الحاوية عند إدخال حاوية جديدة
        if (!isEditMode) {
            try {
                const transaction = db.transaction(STORE_CONTAINERS, 'readonly');
                const store = transaction.objectStore(STORE_CONTAINERS);
                const request = store.get(containerNum);
                
                const exists = await new Promise((resolve) => {
                    request.onsuccess = () => resolve(request.result !== undefined);
                    request.onerror = () => resolve(false);
                });
                
                if (exists) {
                    showToast(`خطأ: رقم الحاوية (${containerNum}) مسجل مسبقاً في قاعدة البيانات!`, 'error');
                    return;
                }
            } catch (err) {
                console.error('Error checking duplicate container:', err);
            }
        }
        const arrivalDate = document.getElementById('arrival_date').value.trim();
        const arrivalDay = document.getElementById('arrival_day').value.trim();
        const destination = document.getElementById('destination').value.trim();
        const entryDate = document.getElementById('entry_date').value.trim();
        const entryDay = document.getElementById('entry_day').value.trim();
        const storageLocation = document.getElementById('storage_location').value;
        const receivingEmployee = document.getElementById('receiving_employee').value.trim();
        
        // التحقق الصارم من الحقول الأساسية
        if (!containerNum || !arrivalDate || !destination || !entryDate || !storageLocation || !receivingEmployee) {
            showToast('يرجى ملء جميع الحقول المطلوبة بنجاح', 'error');
            return;
        }
        
        // التحقق من صيغة الحاوية قبل الحفظ
        const formatRegex = /^[A-Z]+[0-9]+$/;
        if (!formatRegex.test(containerNum)) {
            showToast('صيغة رقم الحاوية غير مطابقة للشرط (حروف إنجليزية تليها أرقام)', 'error');
            return;
        }
        
        // التحقق من صحة التواريخ الهجرية المكتوبة يدويًا
        if (!isValidHijriDate(arrivalDate) || !isValidHijriDate(entryDate)) {
            showToast('الرجاء التأكد من كتابة التواريخ الهجرية بصيغة رقمية صحيحة YYYY/MM/DD', 'error');
            return;
        }
        
        // إعداد السجل للحفظ في قاعدة البيانات
        const containerRecord = {
            containerNum,
            arrivalDate,
            arrivalDay: arrivalDay || getDayNameFromHijriStr(arrivalDate),
            destination,
            entryDate,
            entryDay: entryDay || getDayNameFromHijriStr(entryDate),
            storageLocation,
            receivingEmployee,
            timestamp: new Date().getTime() // وقت الحفظ للفرز والترتيب
        };
        
        try {
            await saveRecord(STORE_CONTAINERS, containerRecord);
            showToast('تم حفظ سجل الحاوية بنجاح في قاعدة البيانات المحلية', 'success');
            
            // إعادة تصفير النموذج
            form.reset();
            initializeDefaultDates();
            containerNumHelper.textContent = 'صيغة الرقم المطلوبة: أحرف إنجليزية تليها أرقام (مثال: MSCU123456)';
            containerNumHelper.className = 'input-helper';
            
            // الانتقال لجدول السجل وتحديث البيانات
            updateDashboardStats();
            await renderContainersTable();
            switchTab('registry');
        } catch (err) {
            console.error(err);
            showToast('فشل حفظ السجل في قاعدة البيانات', 'error');
        }
    });
}

/* ==========================================================================
   7. سجل الحاويات وعمليات التعديل والحذف
   ========================================================================== */

let containersList = [];

async function renderContainersTable() {
    const tbody = document.getElementById('containers-table-body');
    tbody.innerHTML = '';
    
    try {
        containersList = await getAllRecords(STORE_CONTAINERS);
        // فرز الحاويات حسب الأحدث إدخالاً افتراضياً
        containersList.sort((a, b) => b.timestamp - a.timestamp);
        
        applyFiltersAndRender();
    } catch (err) {
        console.error(err);
        tbody.innerHTML = `<tr><td colspan="7" class="text-center" style="color: var(--danger);">فشل تحميل سجل الحاويات</td></tr>`;
    }
}

function applyFiltersAndRender() {
    const tbody = document.getElementById('containers-table-body');
    tbody.innerHTML = '';
    
    const searchVal = document.getElementById('search-container-input').value.trim().toLowerCase();
    const yardFilter = document.getElementById('filter-yard-select').value;
    
    const filtered = containersList.filter(c => {
        // البحث المتقدم اللحظي الشامل (رقم الحاوية، جهة الوصول، الموظف، الساحة، التواريخ والأيام) باللغتين العربية والإنجليزية
        const matchesSearch = !searchVal || 
                              c.containerNum.toLowerCase().includes(searchVal) || 
                              c.destination.toLowerCase().includes(searchVal) || 
                              c.storageLocation.toLowerCase().includes(searchVal) || 
                              c.receivingEmployee.toLowerCase().includes(searchVal) || 
                              c.arrivalDate.toLowerCase().includes(searchVal) || 
                              c.arrivalDay.toLowerCase().includes(searchVal) || 
                              c.entryDate.toLowerCase().includes(searchVal) || 
                              c.entryDay.toLowerCase().includes(searchVal);
        const matchesYard = yardFilter === 'all' || c.storageLocation === yardFilter;
        return matchesSearch && matchesYard;
    });
    
    const isAdmin = isCurrentUserAdmin();

    if (filtered.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="${isAdmin ? 7 : 6}">
                    <div class="empty-state">
                        <svg viewBox="0 0 24 24"><path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-2 10H7v-2h10v2z"/></svg>
                        <p>لا توجد حاويات مطابقة للبحث أو مدخلة حالياً</p>
                    </div>
                </td>
            </tr>
        `;
        return;
    }
    
    filtered.forEach(c => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td>
                <button type="button" onclick="showContainerDetails('${c.containerNum}')" title="عرض تفاصيل الحاوية" style="background:none;border:0;color:var(--secondary);font:inherit;font-weight:bold;cursor:pointer;text-decoration:underline;text-underline-offset:4px;padding:4px;direction:ltr;">
                    ${c.containerNum}
                </button>
            </td>
            <td>
                <div>${c.arrivalDate}</div>
                <small style="color: var(--text-muted);">${c.arrivalDay}</small>
            </td>
            <td>${c.destination}</td>
            <td>
                <div>${c.entryDate}</div>
                <small style="color: var(--text-muted);">${c.entryDay}</small>
            </td>
            <td><span class="badge badge-location">${c.storageLocation}</span></td>
            <td>${c.receivingEmployee}</td>
            ${isAdmin ? `<td>
                <div class="actions-cell">
                    <button class="btn-icon btn-icon-edit" onclick="triggerEditContainer('${c.containerNum}')" title="تعديل">
                        <svg viewBox="0 0 24 24"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>
                    </button>
                    <button class="btn-icon btn-icon-delete" onclick="triggerDeleteContainer('${c.containerNum}')" title="حذف">
                        <svg viewBox="0 0 24 24"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>
                    </button>
                </div>
            </td>` : ''}
        `;
        tbody.appendChild(tr);
    });
}

function setupSearchAndFilters() {
    document.getElementById('search-container-input').addEventListener('input', applyFiltersAndRender);
    document.getElementById('filter-yard-select').addEventListener('change', applyFiltersAndRender);
}

function setupContainerDetailsModal() {
    const modal = document.getElementById('container-details-modal');
    const closeButton = document.getElementById('close-container-details-btn');
    const closeX = document.getElementById('close-container-details-x');
    if (!modal) return;

    const closeModal = () => modal.classList.remove('active');
    if (closeButton) closeButton.addEventListener('click', closeModal);
    if (closeX) closeX.addEventListener('click', closeModal);
    modal.addEventListener('click', event => {
        if (event.target === modal) closeModal();
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && modal.classList.contains('active')) closeModal();
    });
}

window.showContainerDetails = async function(containerNum) {
    const modal = document.getElementById('container-details-modal');
    const grid = document.getElementById('container-details-grid');
    if (!modal || !grid) return;

    try {
        const transaction = db.transaction(STORE_CONTAINERS, 'readonly');
        const store = transaction.objectStore(STORE_CONTAINERS);
        const request = store.get(containerNum);
        const container = await new Promise((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });

        if (!container) {
            showToast('لم يتم العثور على بيانات الحاوية.', 'error');
            return;
        }

        const fields = [
            ['رقم الحاوية', container.containerNum],
            ['جهة الوصول', container.destination],
            ['تاريخ الوصول الهجري', container.arrivalDate],
            ['يوم الوصول', container.arrivalDay],
            ['تاريخ الإدخال الهجري', container.entryDate],
            ['يوم الإدخال', container.entryDay],
            ['مكان التخزين', container.storageLocation],
            ['الموظف المستلم', container.receivingEmployee]
        ];

        grid.innerHTML = '';
        fields.forEach(([label, value]) => {
            const item = document.createElement('div');
            item.style.cssText = 'padding:14px;border:1px solid var(--border-color);border-radius:10px;background:rgba(255,255,255,0.02);';

            const labelElement = document.createElement('div');
            labelElement.textContent = label;
            labelElement.style.cssText = 'font-size:0.8rem;color:var(--text-muted);margin-bottom:7px;';

            const valueElement = document.createElement('div');
            valueElement.textContent = value || '—';
            valueElement.style.cssText = 'font-weight:bold;color:var(--text-light);word-break:break-word;';
            if (label === 'رقم الحاوية') valueElement.style.direction = 'ltr';

            item.append(labelElement, valueElement);
            grid.appendChild(item);
        });

        modal.classList.add('active');
    } catch (error) {
        console.error(error);
        showToast('تعذر فتح تفاصيل الحاوية.', 'error');
    }
};

// تعديل حاوية
window.triggerEditContainer = async function(containerNum) {
    if (!requireAdmin('تعديل الحاويات')) return;

    try {
        const transaction = db.transaction(STORE_CONTAINERS, 'readonly');
        const store = transaction.objectStore(STORE_CONTAINERS);
        const request = store.get(containerNum);
        
        request.onsuccess = () => {
            const c = request.result;
            if (!c) return;
            
            // تعبئة حقول النموذج بالبيانات الحالية للتعديل
            document.getElementById('container_number').value = c.containerNum;
            document.getElementById('container_number').readOnly = true; // منع التعديل على رقم الحاوية عند التعديل لأنه مفتاح أساسي
            isEditMode = true; // تفعيل وضع التعديل
            
            // تحديث نص زر الإرسال للدلالة على وضع التعديل
            const submitBtn = document.querySelector('#container-form button[type="submit"]');
            if (submitBtn) {
                submitBtn.textContent = 'تعديل وتحديث الحاوية المسجلة';
            }
            
            document.getElementById('arrival_date').value = c.arrivalDate;
            document.getElementById('arrival_day').value = c.arrivalDay;
            document.getElementById('destination').value = c.destination;
            document.getElementById('entry_date').value = c.entryDate;
            document.getElementById('entry_day').value = c.entryDay;
            document.getElementById('storage_location').value = c.storageLocation;
            document.getElementById('receiving_employee').value = c.receivingEmployee;
            
            // تحفيز التحقق من رقم الحاوية
            document.getElementById('container_number').dispatchEvent(new Event('input'));
            
            // نقله لتبويب إضافة حاوية
            switchTab('new-container');
            showToast('تم تعبئة بيانات الحاوية للتعديل، اضغط حفظ لتطبيق التعديلات', 'warning');
        };
    } catch (err) {
        console.error(err);
        showToast('فشل تحميل بيانات الحاوية للتعديل', 'error');
    }
};

// حذف حاوية (مع إظهار نافذة تأكيد منبثقة فاخرة)
let containerToDelete = null;
window.triggerDeleteContainer = function(containerNum) {
    if (!requireAdmin('حذف الحاويات')) return;

    containerToDelete = containerNum;
    const modal = document.getElementById('delete-confirm-modal');
    modal.classList.add('active');
};

document.getElementById('confirm-delete-btn').addEventListener('click', async () => {
    if (!requireAdmin('حذف الحاويات')) {
        document.getElementById('delete-confirm-modal').classList.remove('active');
        containerToDelete = null;
        return;
    }

    if (containerToDelete) {
        try {
            await deleteRecord(STORE_CONTAINERS, containerToDelete);
            showToast(`تم حذف الحاوية ${containerToDelete} بنجاح من قاعدة البيانات`, 'success');
            document.getElementById('delete-confirm-modal').classList.remove('active');
            containerToDelete = null;
            updateDashboardStats();
            renderContainersTable();
        } catch (err) {
            console.error(err);
            showToast('فشل حذف الحاوية من قاعدة البيانات', 'error');
        }
    }
});

document.getElementById('cancel-delete-btn').addEventListener('click', () => {
    document.getElementById('delete-confirm-modal').classList.remove('active');
    containerToDelete = null;
});

/* ==========================================================================
   8. تحديث لوحة الإحصائيات (Dashboard Logic)
   ========================================================================== */

async function updateDashboardStats() {
    try {
        const containers = await getAllRecords(STORE_CONTAINERS);
        
        // إجمالي الحاويات
        document.getElementById('stat-total-containers').textContent = containers.length;
        
        // الموظفون المستوردون
        document.getElementById('stat-total-employees').textContent = importedEmployees.length;
        
        // إجمالي الساحات النشطة (التي تحتوي على حاوية واحدة على الأقل حالياً)
        const activeYards = new Set();
        containers.forEach(c => {
            if (c.storageLocation) activeYards.add(c.storageLocation);
        });
        document.getElementById('stat-active-yards').textContent = `${activeYards.size} / 3`;
        
        // واصلة اليوم (التاريخ الهجري الحالي)
        const todayHijri = gregorianToHijri(new Date()).formatted;
        const arrivalsToday = containers.filter(c => c.arrivalDate === todayHijri).length;
        document.getElementById('stat-today-arrivals').textContent = arrivalsToday;
        
        // رسم بياني مبسط لنسبة إشغال الساحات الـ 5
        renderYardChart(containers);
        
    } catch (err) {
        console.error('Error updating dashboard stats:', err);
    }
}

function renderYardChart(containers) {
    const chartContainer = document.getElementById('yard-occupancy-chart');
    chartContainer.innerHTML = '';
    
    // حساب كم عدد الحاويات في كل ساحة
    const yardCounts = {};
    DEFAULT_YARDS.forEach(y => yardCounts[y] = 0);
    
    containers.forEach(c => {
        if (yardCounts[c.storageLocation] !== undefined) {
            yardCounts[c.storageLocation]++;
        }
    });
    
    const maxCount = Math.max(...Object.values(yardCounts), 1); // لتفادي القسمة على صفر
    
    DEFAULT_YARDS.forEach(yard => {
        const count = yardCounts[yard];
        const percentage = Math.round((count / maxCount) * 100);
        
        const row = document.createElement('div');
        row.className = 'yard-chart-row';
        row.innerHTML = `
            <div class="yard-chart-info">
                <span>${yard}</span>
                <span>${count} حاويات</span>
            </div>
            <div class="yard-chart-bar-bg">
                <div class="yard-chart-bar-fill" style="width: ${percentage}%"></div>
            </div>
        `;
        chartContainer.appendChild(row);
    });
}

/* ==========================================================================
   9. إعداد التقارير الأسبوعية المفصلة والطباعة المخصصة
   ========================================================================== */

function setupReportControls() {
    const generateBtn = document.getElementById('generate-report-btn');
    const printBtn = document.getElementById('print-report-btn');
    
    // تهيئة القوائم المنسدلة في صفحة التقرير
    const yearSelect = document.getElementById('report_year_select');
    const monthSelect = document.getElementById('report_month_select');
    
    const currentHijri = gregorianToHijri(new Date());
    
    // خيارات السنوات
    for (let y = currentHijri.year - 3; y <= currentHijri.year + 5; y++) {
        const opt = document.createElement('option');
        opt.value = y;
        opt.textContent = `${y} هـ`;
        if (y === currentHijri.year) opt.selected = true;
        yearSelect.appendChild(opt);
    }
    
    // خيارات الشهور
    for (let m = 1; m <= 12; m++) {
        const opt = document.createElement('option');
        opt.value = m;
        opt.textContent = `شهر ${m}`;
        if (m === currentHijri.month) opt.selected = true;
        monthSelect.appendChild(opt);
    }
    
    generateBtn.addEventListener('click', async () => {
        const selectedYear = parseInt(yearSelect.value);
        const selectedMonth = parseInt(monthSelect.value);
        const selectedWeek = parseInt(document.getElementById('report_week_select').value);
        
        try {
            const containers = await getAllRecords(STORE_CONTAINERS);
            
            // تصفية الحركة بناءً على الأسبوع الهجري المختار
            // الأسبوع الأول: الأيام من 1 إلى 7
            // الأسبوع الثاني: الأيام من 8 إلى 14
            // الأسبوع الثالث: الأيام من 15 إلى 21
            // الأسبوع الرابع: الأيام من 22 إلى 30
            let startDay = 1, endDay = 30;
            if (selectedWeek === 1) { startDay = 1; endDay = 7; }
            else if (selectedWeek === 2) { startDay = 8; endDay = 14; }
            else if (selectedWeek === 3) { startDay = 15; endDay = 21; }
            else if (selectedWeek === 4) { startDay = 22; endDay = 30; }
            
            const filteredContainers = containers.filter(c => {
                if (!c.arrivalDate) return false;
                const parts = c.arrivalDate.split('/').map(Number);
                if (parts.length !== 3) return false;
                
                const matchesYear = parts[0] === selectedYear;
                const matchesMonth = parts[1] === selectedMonth;
                const matchesWeekDays = parts[2] >= startDay && parts[2] <= endDay;
                
                return matchesYear && matchesMonth && matchesWeekDays;
            });
            
            // توليد وعرض ورقة التقرير الورقي
            renderReportSheet(filteredContainers, selectedYear, selectedMonth, selectedWeek, startDay, endDay);
            
        } catch (err) {
            console.error(err);
            showToast('حدث خطأ أثناء جمع البيانات وتوليد التقرير الأسبوعي', 'error');
        }
    });
    
    printBtn.addEventListener('click', () => {
        // تشغيل وضع الطباعة الأصيل في المتصفح أوفلاين
        window.print();
    });
}

function renderReportSheet(containers, year, month, week, startDay, endDay) {
    const sheet = document.getElementById('report-sheet');
    const tableBody = document.getElementById('report-table-body');
    
    // تحديث ترويسة التقرير
    document.getElementById('report-hijri-period').textContent = `الفترة الهجرية: من ${year}/${String(month).padStart(2, '0')}/${String(startDay).padStart(2, '0')} إلى ${year}/${String(month).padStart(2, '0')}/${String(endDay).padStart(2, '0')}`;
    document.getElementById('report-week-title').textContent = `تقرير حركة الحاويات الأسبوعي - الأسبوع ${week}`;
    document.getElementById('report-meta-total').textContent = containers.length;
    
    // حساب توزيع الساحات
    const yardCounts = {};
    DEFAULT_YARDS.forEach(y => yardCounts[y] = 0);
    containers.forEach(c => {
        if (yardCounts[c.storageLocation] !== undefined) yardCounts[c.storageLocation]++;
    });
    
    document.getElementById('report-meta-yard1').textContent = yardCounts["مخزن1"];
    document.getElementById('report-meta-yard2').textContent = yardCounts["مخزن2"];
    document.getElementById('report-meta-others').textContent = yardCounts["مخزن3"];
    
    // تعبئة البيانات في الجدول
    tableBody.innerHTML = '';
    
    if (containers.length === 0) {
        tableBody.innerHTML = `
            <tr>
                <td colspan="6" style="text-align: center; color: #555; padding: 30px;">
                    لا توجد حركة مسجلة خلال هذه الفترة المحددة بالهجري
                </td>
            </tr>
        `;
    } else {
        containers.forEach(c => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td><strong>${c.containerNum}</strong></td>
                <td>${c.arrivalDate} (${c.arrivalDay})</td>
                <td>${c.destination}</td>
                <td>${c.entryDate} (${c.entryDay})</td>
                <td>${c.storageLocation}</td>
                <td>${c.receivingEmployee}</td>
            `;
            tableBody.appendChild(tr);
        });
    }
    
    // جعل الورقة مرئية الآن
    sheet.classList.add('active');
    document.getElementById('print-report-btn').style.display = 'inline-flex';
    
    // نزول الصفحة قليلاً نحو التقرير لمشاهدته
    sheet.scrollIntoView({ behavior: 'smooth' });
}

/* ==========================================================================
   10. أداة النسخ الاحتياطي والاستعادة الذاتية (Backup & Restore Manager)
   ========================================================================== */

function setupBackupRestore() {
    const exportBtn = document.getElementById('export-db-btn');
    const importFileInput = document.getElementById('restore-db-file-input');
    const triggerImportBtn = document.getElementById('trigger-restore-db-btn');
    
    // تصدير قاعدة البيانات لملف JSON محلي وتنزيله للمستخدم
    exportBtn.addEventListener('click', async () => {
        if (!requireAdmin('النسخ الاحتياطي')) return;

        try {
            const containers = await getAllRecords(STORE_CONTAINERS);
            const employees = await getAllRecords(STORE_EMPLOYEES);
            
            const backupData = {
                exportedAt: new Date().toISOString(),
                exportedAtHijri: gregorianToHijri(new Date()).formatted,
                containers,
                employees
            };
            
            // تحويل لنص JSON
            const jsonString = JSON.stringify(backupData, null, 2);
            
            // إنشاء رابط تحميل محلي بدون سيرفر
            const blob = new Blob([jsonString], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `نسخة_احتياطية_إدارة_الحاويات_${gregorianToHijri(new Date()).formatted.replaceAll('/', '-')}.json`;
            a.click();
            
            URL.revokeObjectURL(url);
            showToast('تم تصدير نسخة احتياطية من قاعدة البيانات بنجاح!', 'success');
        } catch (err) {
            console.error(err);
            showToast('حدث خطأ أثناء تصدير نسخة البيانات الاحتياطية', 'error');
        }
    });
    
    // تنشيط نافذة اختيار الملف للاستعادة
    triggerImportBtn.addEventListener('click', () => {
        if (!requireAdmin('استعادة قاعدة البيانات')) return;
        importFileInput.click();
    });
    
    importFileInput.addEventListener('change', (e) => {
        if (!requireAdmin('استعادة قاعدة البيانات')) {
            importFileInput.value = '';
            return;
        }

        if (e.target.files.length > 0) {
            const file = e.target.files[0];
            const reader = new FileReader();
            
            reader.onload = async (event) => {
                try {
                    const data = JSON.parse(event.target.result);
                    
                    // التحقق الأمني من هيكلية البيانات المستوردة
                    if (!data.containers || !data.employees) {
                        showToast('ملف الاستيراد غير صحيح أو تالف! يرجى اختيار ملف النسخة الاحتياطية الصحيح', 'error');
                        return;
                    }
                    
                    // تحذير المستخدم أو التنفيذ مباشرة بالمسح
                    if (confirm('تنبيه: سيتم مسح كافة البيانات الحالية بالكامل واستبدالها ببيانات النسخة الاحتياطية! هل أنت متأكد من الاستمرار؟')) {
                        
                        // مسح البيانات القديمة
                        await clearStore(STORE_CONTAINERS);
                        await clearStore(STORE_EMPLOYEES);
                        
                        // حفظ البيانات الجديدة المستوردة
                        for (const c of data.containers) {
                            await saveRecord(STORE_CONTAINERS, c);
                        }
                        
                        for (const emp of data.employees) {
                            // إزالة حقل ID القديم لكي يُنشئ رقم تلقائي جديد بالترتيب
                            delete emp.id;
                            await saveRecord(STORE_EMPLOYEES, emp);
                        }
                        
                        // إعادة تحميل واجهة العمل
                        await loadEmployeesInMemory();
                        updateDashboardStats();
                        await renderContainersTable();
                        
                        showToast('تم استعادة قاعدة البيانات بالكامل بنجاح!', 'success');
                        importFileInput.value = ''; // تصفير حقل الملف
                        switchTab('dashboard');
                    }
                } catch (err) {
                    console.error(err);
                    showToast('فشل تحليل ملف الاستيراد، يرجى التأكد من سلامة الملف وصيغة JSON', 'error');
                }
            };
            reader.readAsText(file);
        }
    });
}

/* ==========================================================================
   11. إدارة شريط التنقل وحركة التبويبات (Smooth Navigation Tabs)
   ========================================================================== */

function setupNavigation() {
    const menuItems = document.querySelectorAll('.menu-item');
    
    menuItems.forEach(item => {
        item.addEventListener('click', (e) => {
            e.preventDefault();
            const targetTab = item.dataset.tab;
            if (targetTab) {
                switchTab(targetTab);
            }
        });
    });
}

function switchTab(tabId) {
    if (ADMIN_ONLY_TABS.has(tabId) && !isCurrentUserAdmin()) {
        showToast('هذه الصفحة متاحة لمدير النظام فقط.', 'error');
        return;
    }

    currentTab = tabId;
    
    // إزالة الصفة النشطة من كافة التبويبات والأزرار
    document.querySelectorAll('.menu-item').forEach(btn => btn.classList.remove('active'));
    document.querySelectorAll('.content-panel').forEach(panel => {
        panel.classList.remove('active');
    });
    
    // تفعيل التبويب المختار
    const activeBtn = document.querySelector(`.menu-item[data-tab="${tabId}"]`);
    if (activeBtn) activeBtn.classList.add('active');
    
    const activePanel = document.getElementById(`${tabId}-panel`);
    if (activePanel) {
        activePanel.classList.add('active');
    }
    
    // تحديث الهيدر طبقاً للتبويب المختار
    const tabTitles = {
        'dashboard': 'لوحة التحكم والإحصائيات الرئيسية',
        'new-container': 'إدخال وتسجيل حاوية جديدة',
        'registry': 'سجل حركة الحاويات المودعة',
        'employees': 'قاعدة بيانات الموظفين المستوردين',
        'reports': 'التقارير الأسبوعية المفصلة والطباعة',
        'backup': 'النسخ الاحتياطي والأمان المحلي'
    };
    
    document.getElementById('nav-panel-title').textContent = tabTitles[tabId] || 'إدارة الحاويات';
    
    // لوجيك إضافي لكل تبويب عند الدخول إليه
    if (tabId === 'dashboard') {
        updateDashboardStats();
    } else if (tabId === 'registry') {
        renderContainersTable();
    } else if (tabId === 'employees') {
        loadEmployeesInMemory().then(() => renderEmployeesDirectory());
        renderEmployeesPageCharts();
    } else if (tabId === 'backup') {
        loadEmployeesInMemory();
    } else if (tabId === 'new-container') {
        // تعيين تاريخ اليوم افتراضياً فقط إذا لم تكن هناك بيانات تعديل محملة مسبقاً
        const containerNumVal = document.getElementById('container_number').value.trim();
        if (!containerNumVal) {
            initializeDefaultDates();
        }
    }
}

/* ==========================================================================
   12. نظام التنبيهات الصغيرة المرئي (Toast Notification System)
   ========================================================================== */

function showToast(message, type = 'success') {
    const container = document.getElementById('toast-container');
    
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    
    // تحديد الأيقونة بحسب نوع التنبيه
    let iconSvg = '';
    if (type === 'success') {
        iconSvg = `<svg viewBox="0 0 24 24" style="width: 20px; height: 20px; fill: var(--success);"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>`;
    } else if (type === 'error') {
        iconSvg = `<svg viewBox="0 0 24 24" style="width: 20px; height: 20px; fill: var(--danger);"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z"/></svg>`;
    } else {
        iconSvg = `<svg viewBox="0 0 24 24" style="width: 20px; height: 20px; fill: var(--warning);"><path d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z"/></svg>`;
    }
    
    toast.innerHTML = `
        ${iconSvg}
        <span>${message}</span>
    `;
    
    container.appendChild(toast);
    
    // إزالة التنبيه تلقائياً بعد 4 ثوانٍ مع حركة تلاشي
    setTimeout(() => {
        toast.style.transition = 'opacity 0.5s ease';
        toast.style.opacity = '0';
        setTimeout(() => {
            toast.remove();
        }, 500);
    }, 4000);
}

// توليد إحصائيات الرسوم البيانية لصفحة الموظفون والساحات
async function renderEmployeesPageCharts() {
    try {
        const containers = await getAllRecords(STORE_CONTAINERS);
        
        // 1. نسب إشغال ساحات التخزين
        const yardCounts = {};
        DEFAULT_YARDS.forEach(y => yardCounts[y] = 0);
        containers.forEach(c => {
            if (yardCounts[c.storageLocation] !== undefined) {
                yardCounts[c.storageLocation]++;
            }
        });
        
        const maxYardCount = Math.max(...Object.values(yardCounts), 1);
        const yardChartContainer = document.getElementById('employees-yard-occupancy-chart');
        if (yardChartContainer) {
            yardChartContainer.innerHTML = '';
            DEFAULT_YARDS.forEach(yard => {
                const count = yardCounts[yard];
                const percentage = Math.round((count / maxYardCount) * 100);
                
                const row = document.createElement('div');
                row.className = 'yard-chart-row';
                row.style.marginBottom = '14px';
                row.innerHTML = `
                    <div class="yard-chart-info">
                        <span>${yard}</span>
                        <span>${count} حاويات</span>
                    </div>
                    <div class="yard-chart-bar-bg">
                        <div class="yard-chart-bar-fill" style="width: ${percentage}%"></div>
                    </div>
                `;
                yardChartContainer.appendChild(row);
            });
        }
        
        // 2. نسب استلام الموظفين للحاويات (توزيع ضغط العمل)
        const employeeCounts = {};
        containers.forEach(c => {
            if (c.receivingEmployee) {
                employeeCounts[c.receivingEmployee] = (employeeCounts[c.receivingEmployee] || 0) + 1;
            }
        });
        
        const totalContainers = containers.length || 1;
        const workloadChartContainer = document.getElementById('employees-workload-chart');
        
        if (workloadChartContainer) {
            workloadChartContainer.innerHTML = '';
            
            // ترتيب الموظفين تنازلياً حسب الأكثر استلاماً
            const sortedEmployees = Object.entries(employeeCounts).sort((a, b) => b[1] - a[1]);
            
            if (sortedEmployees.length === 0) {
                workloadChartContainer.innerHTML = `
                    <div class="empty-state" style="padding: 30px;">
                        <svg viewBox="0 0 24 24"><path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/></svg>
                        <p>لا توجد بيانات حركة حاويات مسجلة لعرض نسب استلام الموظفين حالياً</p>
                    </div>
                `;
            } else {
                sortedEmployees.forEach(([employeeName, count]) => {
                    const percentage = Math.round((count / totalContainers) * 100);
                    
                    const row = document.createElement('div');
                    row.className = 'yard-chart-row';
                    row.style.marginBottom = '14px';
                    row.innerHTML = `
                        <div class="yard-chart-info">
                            <span>${employeeName}</span>
                            <span>${count} حاويات (${percentage}%)</span>
                        </div>
                        <div class="yard-chart-bar-bg">
                            <div class="yard-chart-bar-fill" style="width: ${percentage}%; background: linear-gradient(90deg, var(--secondary-dark), var(--secondary));"></div>
                        </div>
                    `;
                    workloadChartContainer.appendChild(row);
                });
            }
        }
    } catch (err) {
        console.error('Error rendering employees page charts:', err);
    }
}

// تهيئة شاشة الدخول ودعم تسجيل الدخول بزر Enter
function setupAuthentication() {
    const usernameInput = document.getElementById('username-input');
    const passwordInput = document.getElementById('password-input');

    [usernameInput, passwordInput].forEach(input => {
        if (!input) return;
        input.addEventListener('keydown', event => {
            if (event.key === 'Enter') {
                event.preventDefault();
                login();
            }
        });
        input.addEventListener('input', () => showLoginMessage(''));
    });
}

// استعادة الجلسة داخل نافذة المتصفح الحالية فقط
function restoreAuthenticationState() {
    const username = sessionStorage.getItem(AUTH_SESSION_KEY);
    const hasValidSession = Boolean(username && Object.hasOwn(AUTH_USERS, username));
    applyAuthenticationView(hasValidSession);
}

function getCurrentUsername() {
    return sessionStorage.getItem(AUTH_SESSION_KEY) || '';
}

function isCurrentUserAdmin() {
    return getCurrentUsername() === 'admin';
}

function requireAdmin(actionName = 'هذا الإجراء') {
    if (isCurrentUserAdmin()) return true;
    showToast(`${actionName} متاح لمدير النظام فقط.`, 'error');
    return false;
}

function applyRolePermissions() {
    const isLoggedIn = Boolean(getCurrentUsername());
    const isAdmin = isCurrentUserAdmin();

    document.querySelectorAll('[data-admin-only]').forEach(element => {
        element.style.display = isLoggedIn && isAdmin ? '' : 'none';
    });

    const roleLabel = document.getElementById('current-user-role');
    if (roleLabel) roleLabel.textContent = isAdmin ? 'مدير النظام' : 'عرض فقط';
}

function applyAuthenticationView(isLoggedIn) {
    const loginBtn = document.getElementById('login-btn');
    const logoutBtn = document.getElementById('logout-btn');
    const appContainer = document.getElementById('app-container');
    const loginScreen = document.getElementById('login-screen');

    if (isLoggedIn) {
        if (loginScreen) loginScreen.style.display = 'none';
        if (appContainer) appContainer.style.display = 'flex';
        if (loginBtn) loginBtn.style.display = 'none';
        if (logoutBtn) logoutBtn.style.display = 'flex';
        applyRolePermissions();
    } else {
        if (loginScreen) loginScreen.style.display = 'flex';
        if (appContainer) appContainer.style.display = 'none';
        if (loginBtn) loginBtn.style.display = 'none';
        if (logoutBtn) logoutBtn.style.display = 'none';
        applyRolePermissions();

        window.setTimeout(() => {
            const usernameInput = document.getElementById('username-input');
            if (usernameInput) usernameInput.focus();
        }, 0);
    }
}

function showLoginMessage(message, type = 'error') {
    const messageBox = document.getElementById('login-message');
    if (!messageBox) return;

    if (!message) {
        messageBox.textContent = '';
        messageBox.style.display = 'none';
        return;
    }

    messageBox.textContent = message;
    messageBox.style.display = 'block';
    messageBox.style.color = type === 'success' ? '#b9f6d3' : '#ffd0d0';
    messageBox.style.backgroundColor = type === 'success' ? 'rgba(38, 166, 91, 0.18)' : 'rgba(220, 53, 69, 0.18)';
    messageBox.style.border = type === 'success' ? '1px solid rgba(38, 166, 91, 0.45)' : '1px solid rgba(220, 53, 69, 0.45)';
}

function login() {
    const usernameInput = document.getElementById('username-input');
    const passwordInput = document.getElementById('password-input');
    const username = usernameInput ? usernameInput.value.trim().toLowerCase() : '';
    const password = passwordInput ? passwordInput.value : '';

    if (!username || !password) {
        showLoginMessage('يرجى إدخال اسم المستخدم وكلمة المرور.');
        return;
    }

    if (!Object.hasOwn(AUTH_USERS, username) || AUTH_USERS[username] !== password) {
        showLoginMessage('اسم المستخدم أو كلمة المرور غير صحيحة.');
        if (passwordInput) {
            passwordInput.value = '';
            passwordInput.focus();
        }
        return;
    }

    sessionStorage.setItem(AUTH_SESSION_KEY, username);
    showLoginMessage('');
    if (usernameInput) usernameInput.value = '';
    if (passwordInput) passwordInput.value = '';
    applyAuthenticationView(true);
    showToast(`تم تسجيل الدخول بنجاح بحساب ${username}.`, 'success');
}

function logout() {
    sessionStorage.removeItem(AUTH_SESSION_KEY);
    applyAuthenticationView(false);
    showLoginMessage('تم تسجيل الخروج بنجاح.', 'success');
}

// الإبقاء على الاسم القديم للدالة حتى تعمل أزرار HTML الحالية دون تعارض
function toggleLoginState(shouldLogin) {
    if (shouldLogin) {
        login();
    } else {
        logout();
    }
}
