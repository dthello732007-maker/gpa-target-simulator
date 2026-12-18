const currentGpaInput = document.querySelector('#current-gpa');
const earnedCreditsInput = document.querySelector('#earned-credits');
const targetGpaInput = document.querySelector('#target-gpa');
const courseList = document.querySelector('#course-list');
const courseTemplate = document.querySelector('#course-template');
const errorMessage = document.querySelector('#form-error');

const formatGpa = (value) => value.toFixed(2);

function addCourse(name = '', credits = 3, grade = '3.7') {
  const row = courseTemplate.content.firstElementChild.cloneNode(true);
  row.querySelector('.course-name').value = name;
  row.querySelector('.course-credits').value = credits;
  row.querySelector('.course-grade').value = grade;
  row.querySelectorAll('input, select').forEach((input) => input.addEventListener('input', calculate));
  row.querySelector('.remove-course').addEventListener('click', () => {
    row.remove();
    calculate();
  });
  courseList.append(row);
  calculate();
}

function calculate() {
  const currentGpa = Number(currentGpaInput.value);
  const earnedCredits = Number(earnedCreditsInput.value);
  const targetGpa = Number(targetGpaInput.value);
  const courses = [...courseList.querySelectorAll('.course-row')].map((row) => ({
    name: row.querySelector('.course-name').value.trim(),
    credits: Number(row.querySelector('.course-credits').value),
    grade: Number(row.querySelector('.course-grade').value)
  }));

  let issue = '';
  if (currentGpaInput.value === '' || !Number.isFinite(currentGpa) || currentGpa < 0 || currentGpa > 4) {
    issue = 'GPA hiện tại cần nằm trong khoảng 0 đến 4.0.';
  } else if (earnedCreditsInput.value === '' || !Number.isFinite(earnedCredits) || earnedCredits < 0) {
    issue = 'Số tín chỉ đã tích lũy không thể là số âm hoặc để trống.';
  } else if (targetGpaInput.value === '' || !Number.isFinite(targetGpa) || targetGpa < 0 || targetGpa > 4) {
    issue = 'GPA mục tiêu cần nằm trong khoảng 0 đến 4.0.';
  } else if (courses.some((course) => !Number.isFinite(course.credits) || course.credits <= 0)) {
    issue = 'Mỗi môn học cần có số tín chỉ lớn hơn 0.';
  }

  errorMessage.textContent = issue;
  errorMessage.hidden = !issue;
  if (issue) return;

  const plannedCredits = courses.reduce((sum, course) => sum + course.credits, 0);
  const plannedPoints = courses.reduce((sum, course) => sum + course.credits * course.grade, 0);
  const totalCredits = earnedCredits + plannedCredits;
  const projectedGpa = totalCredits === 0 ? 0 : (currentGpa * earnedCredits + plannedPoints) / totalCredits;
  const difference = projectedGpa - targetGpa;

  document.querySelector('#projected-gpa').textContent = formatGpa(projectedGpa);
  document.querySelector('#total-credits').textContent = `${totalCredits} TC`;
  document.querySelector('#goal-difference').textContent = `${difference >= 0 ? '+' : '−'}${formatGpa(Math.abs(difference))}`;
  document.querySelector('#projected-message').textContent = courses.length
    ? difference >= 0 ? 'Tuyệt vời! Kế hoạch hiện tại đạt mục tiêu.' : 'Điều chỉnh điểm dự kiến để tiến gần mục tiêu hơn.'
    : 'Thêm môn học để xem GPA dự kiến sau kỳ này.';

  const requiredGpaElement = document.querySelector('#required-gpa');
  const requiredMessage = document.querySelector('#required-message');
  if (plannedCredits === 0) {
    requiredGpaElement.textContent = '—';
    requiredMessage.textContent = 'Thêm ít nhất một môn học để tính GPA cần đạt.';
    return;
  }

  const requiredGpa = (targetGpa * totalCredits - currentGpa * earnedCredits) / plannedCredits;
  if (requiredGpa > 4) {
    requiredGpaElement.textContent = `>${formatGpa(4)}`;
    requiredMessage.textContent = 'Mục tiêu chưa thể đạt trong kỳ này, kể cả khi đạt điểm tối đa.';
  } else if (requiredGpa <= 0) {
    requiredGpaElement.textContent = '0.00';
    requiredMessage.textContent = 'Bạn đã đủ điều kiện đạt mục tiêu GPA này.';
  } else {
    requiredGpaElement.textContent = formatGpa(requiredGpa);
    requiredMessage.textContent = `GPA trung bình cần đạt trên ${plannedCredits} tín chỉ dự kiến.`;
  }
}

document.querySelector('#add-course').addEventListener('click', () => addCourse());
[currentGpaInput, earnedCreditsInput, targetGpaInput].forEach((input) => input.addEventListener('input', calculate));
addCourse('Môn học 1', 3, '3.7');
