-- Đợt 2: Gia cố bảo mật database (không đổi logic nghiệp vụ, an toàn với hàm đang chạy)
-- 1. Cố định search_path = public cho các hàm SECURITY DEFINER để tránh cảnh báo 0011_function_search_path_mutable
--    (Đã kiểm tra thân hàm trên DB thật: cả 3 hàm đều ghi rõ schema public. hoặc auth.)
-- 2. Thu hồi quyền thừa mức bảng trên public.user_workspaces

alter function public.mark_order_paid_and_credit(text, integer, text) set search_path = public;
alter function public.consume_bonus_credit(uuid, text) set search_path = public;
alter function public.resolve_login_email(text) set search_path = public;

revoke truncate, references, trigger on table public.user_workspaces from anon, authenticated;
